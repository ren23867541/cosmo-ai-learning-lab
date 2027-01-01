import type {
  AiRequest,
  AiTaskType,
  DegradeTrigger,
  ProviderAdapter,
  ProviderExecutionResult,
} from '../types';

/**
 * 外部模型 HTTP 适配器骨架（纯前端逻辑层契约）
 *
 * 【安全红线 / KEY 注入约束】
 * 1. 本文件严禁硬编码或读取任何真实第三方 API Key（如 OpenAI / Gemini / OCR Key）。
 * 2. 所有第三方凭证只允许在受控服务端（如 Supabase Edge Functions 或后端 Node 网关）通过
 *    服务端环境变量注入到上游请求头中；浏览器/前端 bundle 必须保持零密钥。
 * 3. 如未配置受控服务端转发 endpoint，本适配器必须显式返回 unavailable，绝不伪造外部 AI 响应。
 */

export interface HttpAdapterConfig {
  name?: string;
  /** 受控己方服务端网关转发地址；未配置时明确 unavailable */
  endpoint?: string;
  modelName?: string;
  supportedTasks?: readonly AiTaskType[];
  timeoutMs?: number;
  /** 瞬态错误最多重试次数，默认 1 次 */
  maxRetries?: number;
  /** 每次外部调用估算单价（元），仅用于用量账本核算 */
  unitCostCny?: number;
  /** 可注入自定义 fetcher，便于单元测试且不访问真实外网 */
  fetcher?: typeof fetch;
  /** 附加非敏感请求头（禁止传入真实第三方 API Key） */
  extraHeaders?: Record<string, string>;
}

interface MappedHttpError {
  code: string;
  message: string;
  trigger: DegradeTrigger;
  retryable: boolean;
}

export function mapHttpStatusToError(status: number): MappedHttpError {
  if (status === 400) {
    return {
      code: 'HTTP_400_BAD_REQUEST',
      message: '外部模型请求参数格式错误 (400)',
      trigger: 'error',
      retryable: false,
    };
  }
  if (status === 401 || status === 403) {
    return {
      code: 'HTTP_AUTH_ERROR',
      message: `服务端鉴权失败 (${status})，请检查服务端密钥注入配置`,
      trigger: 'unavailable',
      retryable: false,
    };
  }
  if (status === 408) {
    return {
      code: 'HTTP_408_TIMEOUT',
      message: '外部模型响应超时 (408)',
      trigger: 'timeout',
      retryable: true,
    };
  }
  if (status === 429) {
    return {
      code: 'HTTP_429_RATE_LIMITED',
      message: '外部模型触发限流 (429)',
      trigger: 'unavailable',
      retryable: true,
    };
  }
  if (status >= 500) {
    return {
      code: `HTTP_${status}_UPSTREAM_ERROR`,
      message: `外部模型上游服务不可用 (${status})`,
      trigger: 'unavailable',
      retryable: true,
    };
  }
  return {
    code: `HTTP_${status}_ERROR`,
    message: `外部模型返回异常状态码 (${status})`,
    trigger: 'error',
    retryable: false,
  };
}

export class HttpModelAdapter implements ProviderAdapter {
  readonly name: string;
  readonly source = 'external_model' as const;
  readonly supportedTasks: readonly AiTaskType[];

  private readonly endpoint: string;
  private readonly modelName: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly unitCostCny: number;
  private readonly fetcher?: typeof fetch;
  private readonly extraHeaders: Record<string, string>;

  constructor(config: HttpAdapterConfig = {}) {
    this.name = config.name ?? 'external_http_adapter';
    this.endpoint = (config.endpoint ?? '').trim();
    this.modelName = config.modelName ?? 'server-injected-model';
    this.supportedTasks = config.supportedTasks ?? [
      'ocr',
      'diagnose',
      'generate_variant',
    ];
    this.timeoutMs = config.timeoutMs ?? 10_000;
    this.maxRetries = Math.max(0, Math.min(config.maxRetries ?? 1, 1));
    this.unitCostCny = config.unitCostCny ?? 0.02;
    this.fetcher = config.fetcher;
    this.extraHeaders = { ...(config.extraHeaders ?? {}) };
  }

  isConfigured(): boolean {
    return this.endpoint.length > 0;
  }

  private async fetchWithTimeout(
    url: string,
    init: RequestInit,
    timeoutMs: number,
    outerSignal?: AbortSignal
  ): Promise<Response> {
    const fetchFn = this.fetcher ?? globalThis.fetch;
    if (typeof fetchFn !== 'function') {
      throw new Error('NO_FETCH_IMPLEMENTATION');
    }

    const controller = new AbortController();
    const onOuterAbort = () => controller.abort();
    if (outerSignal) {
      if (outerSignal.aborted) {
        controller.abort();
      } else {
        outerSignal.addEventListener('abort', onOuterAbort, { once: true });
      }
    }

    let timerId: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeoutPromise = new Promise<never>((_, reject) => {
        timerId = setTimeout(() => {
          controller.abort();
          const err = new Error(`HTTP 请求超时 (${timeoutMs}ms)`);
          err.name = 'AbortError';
          reject(err);
        }, Math.max(1, timeoutMs));
      });

      return await Promise.race([
        fetchFn(url, { ...init, signal: controller.signal }),
        timeoutPromise,
      ]);
    } finally {
      if (timerId !== undefined) clearTimeout(timerId);
      if (outerSignal) outerSignal.removeEventListener('abort', onOuterAbort);
    }
  }

  async execute<TPayload = unknown, TData = unknown>(
    request: AiRequest<TPayload>,
    signal?: AbortSignal
  ): Promise<ProviderExecutionResult<TData>> {
    // 未配置服务端 endpoint 时明确返回 unavailable，严禁静默伪造响应
    if (!this.isConfigured()) {
      return {
        ok: false,
        data: null,
        source: 'unavailable',
        error_code: 'ENDPOINT_UNCONFIGURED',
        error_message: '未配置外部模型服务端转发 endpoint（API Key 仅允许服务端注入）',
        trigger: 'unconfigured',
        usage: { units: 0, estimated_cost_cny: 0 },
      };
    }

    const totalAttempts = 1 + this.maxRetries;
    let lastError: MappedHttpError = {
      code: 'UNKNOWN_HTTP_ERROR',
      message: '外部模型调用失败',
      trigger: 'error',
      retryable: false,
    };

    const effectiveTimeout = request.timeout_ms ?? this.timeoutMs;
    const url = `${this.endpoint.replace(/\/+$/, '')}/${request.task}`;

    for (let attempt = 0; attempt < totalAttempts; attempt += 1) {
      try {
        const response = await this.fetchWithTimeout(
          url,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Idempotency-Key': request.idempotency_key,
              ...this.extraHeaders,
            },
            body: JSON.stringify({
              idempotency_key: request.idempotency_key,
              task: request.task,
              model: this.modelName,
              payload: request.payload,
            }),
          },
          effectiveTimeout,
          signal
        );

        if (!response.ok) {
          lastError = mapHttpStatusToError(response.status);
          if (lastError.retryable && attempt < totalAttempts - 1) {
            continue;
          }
          return {
            ok: false,
            data: null,
            source: 'unavailable',
            error_code: lastError.code,
            error_message: lastError.message,
            trigger: lastError.trigger,
            usage: { units: 0, estimated_cost_cny: 0 },
          };
        }

        let parsed: Record<string, unknown>;
        try {
          parsed = (await response.json()) as Record<string, unknown>;
        } catch {
          return {
            ok: false,
            data: null,
            source: 'unavailable',
            error_code: 'INVALID_JSON_RESPONSE',
            error_message: '外部模型返回非合法 JSON 响应',
            trigger: 'error',
            usage: { units: 0, estimated_cost_cny: 0 },
          };
        }

        const data = ('data' in parsed ? parsed.data : parsed) as TData;
        const usageObj = parsed.usage as Partial<{ units: number; estimated_cost_cny: number }> | undefined;

        return {
          ok: true,
          data,
          source: 'external_model',
          honest_label: `外部模型输出 (${this.modelName})`,
          usage: {
            units: usageObj?.units ?? 1,
            estimated_cost_cny: usageObj?.estimated_cost_cny ?? this.unitCostCny,
          },
        };
      } catch (err) {
        const isAbort =
          err instanceof Error &&
          (err.name === 'AbortError' || /timeout|aborted/i.test(err.message));

        lastError = isAbort
          ? {
              code: 'TIMEOUT',
              message: `外部模型 HTTP 请求超时 (${effectiveTimeout}ms)`,
              trigger: 'timeout',
              retryable: true,
            }
          : {
              code: 'NETWORK_ERROR',
              message: err instanceof Error ? err.message : '网络请求异常',
              trigger: 'unavailable',
              retryable: true,
            };

        if (lastError.retryable && attempt < totalAttempts - 1 && !signal?.aborted) {
          continue;
        }
      }
    }

    return {
      ok: false,
      data: null,
      source: 'unavailable',
      error_code: lastError.code,
      error_message: lastError.message,
      trigger: lastError.trigger,
      usage: { units: 0, estimated_cost_cny: 0 },
    };
  }
}

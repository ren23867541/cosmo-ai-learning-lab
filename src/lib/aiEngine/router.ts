import { HttpModelAdapter } from './providers/httpAdapter';
import { LocalDeterministicProvider } from './providers/localDeterministic';
import type {
  AiRequest,
  AiTaskType,
  ProviderAdapter,
  ProviderExecutionResult,
} from './types';

export type SympyFetcher = (
  input: string,
  init?: RequestInit
) => Promise<Response>;

export interface SympyServiceAdapterConfig {
  name?: string;
  /** 本地 SymPy 服务地址，如 http://127.0.0.1:8787；为空时视为未配置 */
  endpoint?: string;
  timeoutMs?: number;
  /** 可注入式 fetcher，便于单测无需真实网络或本地 Python 进程 */
  fetcher?: SympyFetcher;
}

/**
 * 本地 SymPy 验算/判题服务适配器接口（面向 verify / grade 任务）
 */
export class SympyServiceAdapter implements ProviderAdapter {
  readonly name: string;
  readonly source = 'local_deterministic' as const;
  readonly supportedTasks: readonly AiTaskType[] = ['verify', 'grade'];

  private readonly endpoint: string;
  private readonly timeoutMs: number;
  private readonly fetcher?: SympyFetcher;

  constructor(config: SympyServiceAdapterConfig = {}) {
    this.name = config.name ?? 'sympy_local_service';
    this.endpoint = (config.endpoint ?? '').trim();
    this.timeoutMs = config.timeoutMs ?? 2_000;
    this.fetcher = config.fetcher;
  }

  isConfigured(): boolean {
    return this.endpoint.length > 0;
  }

  async execute<TPayload = unknown, TData = unknown>(
    request: AiRequest<TPayload>,
    signal?: AbortSignal
  ): Promise<ProviderExecutionResult<TData>> {
    if (!this.isConfigured()) {
      return {
        ok: false,
        data: null,
        source: 'unavailable',
        error_code: 'SYMPY_UNCONFIGURED',
        error_message: '未配置本地 SymPy 验算服务地址',
        trigger: 'unconfigured',
        usage: { units: 0, estimated_cost_cny: 0 },
      };
    }

    const fetchFn = this.fetcher ?? globalThis.fetch;
    if (typeof fetchFn !== 'function') {
      return {
        ok: false,
        data: null,
        source: 'unavailable',
        error_code: 'NO_FETCH',
        error_message: '当前运行环境不支持 fetch 调用',
        trigger: 'unavailable',
        usage: { units: 0, estimated_cost_cny: 0 },
      };
    }

    const effectiveTimeout = request.timeout_ms ?? this.timeoutMs;
    const controller = new AbortController();
    const onOuterAbort = () => controller.abort();
    if (signal) {
      if (signal.aborted) {
        controller.abort();
      } else {
        signal.addEventListener('abort', onOuterAbort, { once: true });
      }
    }

    let timerId: ReturnType<typeof setTimeout> | undefined;
    try {
      const path = request.task === 'grade' ? 'grade' : 'verify';
      const url = `${this.endpoint.replace(/\/+$/, '')}/${path}`;

      const timeoutPromise = new Promise<never>((_, reject) => {
        timerId = setTimeout(() => {
          controller.abort();
          const err = new Error(`SymPy 服务响应超时 (${effectiveTimeout}ms)`);
          err.name = 'AbortError';
          reject(err);
        }, Math.max(1, effectiveTimeout));
      });

      const response = await Promise.race([
        fetchFn(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': request.idempotency_key,
          },
          body: JSON.stringify(request.payload),
          signal: controller.signal,
        }),
        timeoutPromise,
      ]);

      if (!response.ok) {
        return {
          ok: false,
          data: null,
          source: 'unavailable',
          error_code: `SYMPY_HTTP_${response.status}`,
          error_message: `SymPy 本地服务返回状态 ${response.status}`,
          trigger: response.status === 408 ? 'timeout' : 'unavailable',
          usage: { units: 0, estimated_cost_cny: 0 },
        };
      }

      const json = (await response.json()) as Record<string, unknown>;
      const data = ('data' in json ? json.data : json) as TData;
      return {
        ok: true,
        data,
        source: 'local_deterministic',
        honest_label: '本地 SymPy 符号引擎',
        usage: { units: 1, estimated_cost_cny: 0 },
      };
    } catch (err) {
      const isTimeout =
        err instanceof Error &&
        (err.name === 'AbortError' || /timeout|aborted/i.test(err.message));
      return {
        ok: false,
        data: null,
        source: 'unavailable',
        error_code: isTimeout ? 'SYMPY_TIMEOUT' : 'SYMPY_UNAVAILABLE',
        error_message: err instanceof Error ? err.message : 'SymPy 本地服务调用失败',
        trigger: isTimeout ? 'timeout' : 'unavailable',
        usage: { units: 0, estimated_cost_cny: 0 },
      };
    } finally {
      if (timerId !== undefined) clearTimeout(timerId);
      if (signal) signal.removeEventListener('abort', onOuterAbort);
    }
  }
}

export interface TaskRouterConfig {
  externalProvider?: ProviderAdapter;
  localProvider?: ProviderAdapter;
  sympyProvider?: ProviderAdapter;
}

export interface ResolvedRoute {
  task: AiTaskType;
  primary: ProviderAdapter;
  fallback: ProviderAdapter;
  routeKind: 'external_or_local' | 'sympy_or_local';
}

/**
 * 任务路由器：
 * - ocr / diagnose / generate_variant -> externalProvider（未配置则降级 localProvider）
 * - verify / grade -> sympyProvider（本地 SymPy 服务适配器，未配置/不可用则降级 localProvider）
 */
export class TaskRouter {
  readonly externalProvider: ProviderAdapter;
  readonly localProvider: ProviderAdapter;
  readonly sympyProvider: ProviderAdapter;

  constructor(config: TaskRouterConfig = {}) {
    this.externalProvider = config.externalProvider ?? new HttpModelAdapter();
    this.localProvider = config.localProvider ?? new LocalDeterministicProvider();
    this.sympyProvider = config.sympyProvider ?? new SympyServiceAdapter();
  }

  resolve(task: AiTaskType): ResolvedRoute {
    if (task === 'verify' || task === 'grade') {
      return {
        task,
        primary: this.sympyProvider,
        fallback: this.localProvider,
        routeKind: 'sympy_or_local',
      };
    }

    return {
      task,
      primary: this.externalProvider,
      fallback: this.localProvider,
      routeKind: 'external_or_local',
    };
  }

  getRoutingSummary(): Record<
    AiTaskType,
    {
      primary: string;
      primaryConfigured: boolean;
      fallback: string;
      routeKind: ResolvedRoute['routeKind'];
    }
  > {
    const tasks: AiTaskType[] = ['ocr', 'diagnose', 'generate_variant', 'verify', 'grade'];
    const result = {} as Record<
      AiTaskType,
      {
        primary: string;
        primaryConfigured: boolean;
        fallback: string;
        routeKind: ResolvedRoute['routeKind'];
      }
    >;
    for (const task of tasks) {
      const route = this.resolve(task);
      result[task] = {
        primary: route.primary.name,
        primaryConfigured: route.primary.isConfigured(),
        fallback: route.fallback.name,
        routeKind: route.routeKind,
      };
    }
    return result;
  }
}

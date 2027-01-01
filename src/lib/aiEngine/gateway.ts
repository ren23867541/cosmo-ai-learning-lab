import { executeWithFallback, type FallbackStepResult } from './fallback';
import { scanOcrRisks } from './ocrRisk';
import { createOcrUnavailableResult } from './providers/localDeterministic';
import { QuotaManager, type UsageLedgerEntry } from './quota';
import { TaskRouter } from './router';
import type {
  AiRequest,
  AiResponse,
  AiTaskType,
  DomainWarning,
  GradeResult,
  OcrResult,
  ProviderAdapter,
} from './types';

export interface AiGatewayConfig {
  router?: TaskRouter;
  quotaManager?: QuotaManager;
  /** 可选 L1 异构备用服务提供方（未配置时如实跳过） */
  backupProvider?: ProviderAdapter;
  /** 可选 L2 缓存/静态模板提供方（优先于本地确定性） */
  cacheTemplateProvider?: ProviderAdapter;
  /** 默认按任务超时毫秒数 */
  defaultTimeoutMs?: number;
  taskTimeoutMs?: Partial<Record<AiTaskType, number>>;
}

export interface GatewayExecuteOptions {
  idempotency_key?: string;
  user_id?: string;
  timeout_ms?: number;
}

const DEFAULT_TASK_TIMEOUTS: Record<AiTaskType, number> = {
  ocr: 10_000,
  diagnose: 15_000,
  generate_variant: 20_000,
  verify: 2_500,
  grade: 2_500,
};

function generateDeterministicKey(task: AiTaskType, payload: unknown, seq: number): string {
  const snippet = JSON.stringify(payload ?? {});
  let hash = 0;
  for (let i = 0; i < snippet.length; i += 1) {
    hash = (hash * 31 + snippet.charCodeAt(i)) >>> 0;
  }
  return `req-${task}-${hash.toString(16)}-${seq}`;
}

function buildManualFallback<TData>(
  task: AiTaskType,
  reason: string
): FallbackStepResult<TData> {
  if (task === 'ocr') {
    return {
      ok: false,
      data: createOcrUnavailableResult() as unknown as TData,
      source: 'unavailable',
      provider_name: 'manual_fallback_l2',
      honest_label: '未接入外部OCR·手动录入降级（非AI）',
      usage: { units: 0, estimated_cost_cny: 0 },
      error_code: 'OCR_MANUAL_FALLBACK',
      reason,
    };
  }

  return {
    ok: false,
    data: null,
    source: 'unavailable',
    provider_name: 'manual_fallback_l2',
    honest_label: 'L2 手动/对照自评降级（非AI）',
    usage: { units: 0, estimated_cost_cny: 0 },
    error_code: 'FALLBACK_L2_MANUAL',
    reason,
  };
}

/**
 * AI Engine 统一网关入口
 * 链路：幂等去重 -> 配额与预算熔断校验 -> 任务路由 -> 四级降级与超时控制 -> 用量账本记录
 * 诚实原则：未配置外部服务时走本地确定性实现并明确标注 source 与 honest_label，绝不宣称 AI 分析。
 */
export class AiGateway {
  readonly router: TaskRouter;
  readonly quotaManager: QuotaManager;
  private readonly backupProvider?: ProviderAdapter;
  private readonly cacheTemplateProvider?: ProviderAdapter;
  private readonly defaultTimeoutMs?: number;
  private readonly taskTimeoutMs: Record<AiTaskType, number>;
  private requestSeq = 0;

  constructor(config: AiGatewayConfig = {}) {
    this.router = config.router ?? new TaskRouter();
    this.quotaManager = config.quotaManager ?? new QuotaManager();
    this.backupProvider = config.backupProvider;
    this.cacheTemplateProvider = config.cacheTemplateProvider;
    this.defaultTimeoutMs = config.defaultTimeoutMs;
    this.taskTimeoutMs = {
      ...DEFAULT_TASK_TIMEOUTS,
      ...(config.taskTimeoutMs ?? {}),
    };
  }

  async execute<TPayload = unknown, TData = unknown>(
    task: AiTaskType,
    payload: TPayload,
    options: GatewayExecuteOptions = {}
  ): Promise<AiResponse<TData>> {
    this.requestSeq += 1;
    const idempotencyKey =
      options.idempotency_key?.trim() ||
      generateDeterministicKey(task, payload, this.requestSeq);

    const request: AiRequest<TPayload> = {
      idempotency_key: idempotencyKey,
      task,
      payload,
      user_id: options.user_id ?? 'anonymous',
      timeout_ms:
        options.timeout_ms ??
        this.defaultTimeoutMs ??
        this.taskTimeoutMs[task],
      timestamp: new Date().toISOString(),
    };

    return this.executeRequest<TPayload, TData>(request);
  }

  async executeRequest<TPayload = unknown, TData = unknown>(
    request: AiRequest<TPayload>
  ): Promise<AiResponse<TData>> {
    const startMs = Date.now();
    const userId = request.user_id ?? 'anonymous';

    // 1. 幂等键去重：相同 key 直接返回缓存响应，不重复扣配额、不重复记账
    const cached = this.quotaManager.getCachedResponse<TData>(
      request.idempotency_key,
      userId
    );
    if (cached) {
      return {
        ...cached,
        cached: true,
      };
    }

    // 2. 每日配额与预算熔断检查
    const quotaCheck = this.quotaManager.checkQuota(request.task, userId);
    if (!quotaCheck.allowed) {
      const isBudget = quotaCheck.reason === 'budget_circuit_open';
      const errorCode = isBudget ? 'BUDGET_CIRCUIT_OPEN' : 'QUOTA_EXCEEDED';
      const degradeReason = quotaCheck.message;
      const latencyMs = Math.max(0, Date.now() - startMs);

      this.quotaManager.recordUsage({
        user_id: userId,
        idempotency_key: request.idempotency_key,
        task: request.task,
        source: 'unavailable',
        provider_name: 'quota_circuit_breaker',
        fallback_level: 'L3',
        degraded: true,
        degrade_reason: degradeReason,
        units: 0,
        estimated_cost_cny: 0,
        latency_ms: latencyMs,
        status: isBudget ? 'blocked_budget' : 'blocked_quota',
      });

      return {
        idempotency_key: request.idempotency_key,
        task: request.task,
        ok: false,
        data:
          request.task === 'ocr'
            ? (createOcrUnavailableResult() as unknown as TData)
            : null,
        source: 'unavailable',
        degraded: true,
        degrade_reason: degradeReason,
        fallback_level: 'L3',
        provider_name: 'quota_circuit_breaker',
        honest_label: isBudget
          ? 'L3 预算熔断·保留手动录入与本地练习'
          : 'L3 今日配额耗尽·保留手动录入与本地练习',
        latency_ms: latencyMs,
        usage: { units: 0, estimated_cost_cny: 0 },
        cached: false,
        error_code: errorCode,
      };
    }

    // 3. 路由解析
    const route = this.router.resolve(request.task);
    const timeoutMs =
      request.timeout_ms ??
      this.defaultTimeoutMs ??
      this.taskTimeoutMs[request.task];

    // 4. 四级降级执行与超时控制
    const outcome = await executeWithFallback<TData>({
      task: request.task,
      timeoutMs,
      handlers: {
        L0: {
          name: route.primary.name,
          isConfigured: () => route.primary.isConfigured(),
          execute: (signal) => route.primary.execute<TPayload, TData>(request, signal),
        },
        L1: this.backupProvider
          ? {
              name: this.backupProvider.name,
              isConfigured: () => this.backupProvider!.isConfigured(),
              execute: (signal) => this.backupProvider!.execute<TPayload, TData>(request, signal),
            }
          : {
              name: 'hetero_backup_unconfigured',
              isConfigured: () => false,
              execute: async () => ({
                ok: false,
                data: null,
                source: 'unavailable' as const,
                trigger: 'unconfigured' as const,
                error_code: 'BACKUP_UNCONFIGURED',
                error_message: '异构备用服务未配置',
              }),
            },
        L2: {
          name: this.cacheTemplateProvider
            ? `${this.cacheTemplateProvider.name}+${route.fallback.name}`
            : route.fallback.name,
          isConfigured: () =>
            (this.cacheTemplateProvider?.isConfigured() ?? false) ||
            route.fallback.isConfigured(),
          execute: async (signal) => {
            if (this.cacheTemplateProvider?.isConfigured()) {
              const cached = await this.cacheTemplateProvider.execute<TPayload, TData>(request, signal);
              if (cached.ok) return cached;
            }
            return route.fallback.execute<TPayload, TData>(request, signal);
          },
        },
        terminal: () =>
          buildManualFallback<TData>(
            request.task,
            '上游服务与本地降级均不可用，切换手动/自评模式'
          ),
      },
    });

    // 若外部 OCR 成功返回文本，自动补充低置信风险扫描 risk_spans
    let finalData = outcome.data;
    let finalSource = outcome.source;
    let finalFallbackLevel = outcome.fallback_level;
    let finalOk = outcome.ok;

    if (request.task === 'ocr' && finalData && typeof finalData === 'object') {
      const ocrData = finalData as unknown as OcrResult;
      if (ocrData.status === 'unavailable') {
        finalSource = 'unavailable';
        finalFallbackLevel = 'L2';
        finalOk = false;
      } else if (ocrData.raw_text && (!ocrData.risk_spans || ocrData.risk_spans.length === 0)) {
        finalData = {
          ...ocrData,
          risk_spans: scanOcrRisks(ocrData.raw_text),
        } as unknown as TData;
      }
    }

    // 若为 grade 任务，规范化并透传 domain_warning / domain_note / feedback / fallback 标记
    let triggeredDomainWarning: DomainWarning | null = null;
    if (request.task === 'grade' && finalData && typeof finalData === 'object') {
      const rawGrade = finalData as unknown as Partial<GradeResult> & Record<string, unknown>;
      const rawWarning = rawGrade.domain_warning;
      const normalizedWarning: DomainWarning | null =
        rawWarning &&
        typeof rawWarning === 'object' &&
        typeof (rawWarning as DomainWarning).message === 'string'
          ? {
              type: String((rawWarning as DomainWarning).type || 'domain_expanded'),
              message: (rawWarning as DomainWarning).message,
              student_domain: (rawWarning as DomainWarning).student_domain,
              expected_domain: (rawWarning as DomainWarning).expected_domain,
              lost_restrictions: Array.isArray((rawWarning as DomainWarning).lost_restrictions)
                ? (rawWarning as DomainWarning).lost_restrictions
                : undefined,
            }
          : null;
      triggeredDomainWarning = normalizedWarning;

      const verdict =
        rawGrade.verdict === 'correct' || rawGrade.verdict === 'incorrect'
          ? rawGrade.verdict
          : 'uncertain';
      const domainNote =
        typeof rawGrade.domain_note === 'string'
          ? rawGrade.domain_note
          : normalizedWarning?.message ?? null;
      const defaultFeedback =
        verdict === 'correct'
          ? normalizedWarning
            ? `答案在原定义域内等价正确，但存在定义域提醒：${normalizedWarning.message}`
            : 'SymPy 符号判题确认等价正确。'
          : verdict === 'incorrect'
            ? domainNote || 'SymPy 符号判题确认与参考答案不等价。'
            : domainNote || '无法确认表达式等价性（uncertain），系统不判错，请对照解析自评。';

      finalData = {
        ...rawGrade,
        verdict,
        grade_source: rawGrade.grade_source ?? (verdict === 'uncertain' ? 'self_checked_fallback' : 'sympy_a'),
        is_certain: typeof rawGrade.is_certain === 'boolean' ? rawGrade.is_certain : verdict !== 'uncertain',
        feedback: typeof rawGrade.feedback === 'string' && rawGrade.feedback.trim() ? rawGrade.feedback : defaultFeedback,
        fallback_self_check_required:
          typeof rawGrade.fallback_self_check_required === 'boolean'
            ? rawGrade.fallback_self_check_required
            : verdict === 'uncertain',
        domain_warning: normalizedWarning,
        domain_note: domainNote,
      } as unknown as TData;
    }

    // 5. 用量账本记录（含 domain_warning 触发记录）
    const ledgerStatus: UsageLedgerEntry['status'] = !finalOk
      ? outcome.degraded
        ? 'degraded'
        : 'failed'
      : outcome.degraded
        ? 'degraded'
        : 'succeeded';

    this.quotaManager.recordUsage({
      user_id: userId,
      idempotency_key: request.idempotency_key,
      task: request.task,
      source: finalSource,
      provider_name: outcome.provider_name,
      fallback_level: finalFallbackLevel,
      degraded: outcome.degraded,
      degrade_reason: outcome.degrade_reason,
      units: outcome.usage.units,
      estimated_cost_cny: outcome.usage.estimated_cost_cny,
      latency_ms: outcome.latency_ms,
      status: ledgerStatus,
      domain_warning: Boolean(triggeredDomainWarning),
      domain_warning_type: triggeredDomainWarning?.type ?? null,
    });

    const response: AiResponse<TData> = {
      idempotency_key: request.idempotency_key,
      task: request.task,
      ok: finalOk,
      data: finalData,
      source: finalSource,
      degraded: outcome.degraded,
      degrade_reason: outcome.degrade_reason,
      fallback_level: finalFallbackLevel,
      provider_name: outcome.provider_name,
      honest_label: outcome.honest_label,
      latency_ms: outcome.latency_ms,
      usage: outcome.usage,
      cached: false,
      error_code: outcome.error_code,
      degrade_trail: outcome.degrade_trail,
    };

    // 6. 写入幂等缓存（重复提交相同 idempotency_key 不再重复执行与计费）
    this.quotaManager.cacheResponse(request.idempotency_key, response, userId);

    return response;
  }

  getLedger(): UsageLedgerEntry[] {
    return this.quotaManager.getLedger();
  }

  serializeLedger(): string {
    return this.quotaManager.serialize();
  }
}

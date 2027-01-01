import type {
  AiSource,
  AiTaskType,
  AiUsage,
  DegradeTrailItem,
  DegradeTrigger,
  FallbackLevel,
  ProviderExecutionResult,
} from './types';

export const FALLBACK_LEVEL_ORDER: readonly FallbackLevel[] = ['L0', 'L1', 'L2', 'L3'];

/**
 * 统一降级层级定义（与 PHASE2A-开发计划.md 5.5 节一致，Closure 核对后统一）：
 * L0 主力服务（外部主力模型 / SymPy 主路径）
 * L1 异构备用服务（第二外部服务商，未配置时如实记 unconfigured 跳过）
 * L2 缓存 / 本地确定性 / 手动录入与对照自评
 * L3 配额耗尽 / 全局预算硬熔断（仅网关配额检查产生，保留本地与手动功能）
 */
export const FALLBACK_LEVEL_LABELS: Record<FallbackLevel, string> = {
  L0: 'L0 主力服务',
  L1: 'L1 异构备用服务',
  L2: 'L2 缓存/本地确定性/手动降级',
  L3: 'L3 配额耗尽/预算熔断',
};

export const DEGRADE_TRIGGER_LABELS: Record<DegradeTrigger, string> = {
  timeout: '请求超时',
  error: '执行异常',
  unavailable: '服务不可用',
  unconfigured: '外部服务未配置',
};

export class TimeoutError extends Error {
  readonly code = 'TIMEOUT';
  constructor(timeoutMs: number) {
    super(`任务执行超过超时阈值 (${timeoutMs}ms)`);
    this.name = 'TimeoutError';
  }
}

export interface FallbackStepResult<TData = unknown> {
  ok: boolean;
  data: TData | null;
  source: AiSource;
  provider_name: string;
  honest_label: string;
  usage: AiUsage;
  error_code?: string | null;
  trigger?: DegradeTrigger;
  reason?: string;
}

export interface FallbackLevelHandler<TData = unknown> {
  name: string;
  isConfigured?: () => boolean;
  execute: (signal: AbortSignal) => Promise<ProviderExecutionResult<TData>>;
}

export interface FallbackExecutionOptions<TData = unknown> {
  task: AiTaskType;
  timeoutMs: number;
  handlers: {
    L0?: FallbackLevelHandler<TData>;
    L1?: FallbackLevelHandler<TData>;
    L2?: FallbackLevelHandler<TData>;
    /** 终局手动/自评降级，层级为 L2（计划 5.5 节）；L3 仅配额/预算熔断 */
    terminal: () => FallbackStepResult<TData>;
  };
}

export interface FallbackExecutionOutcome<TData = unknown> {
  ok: boolean;
  data: TData | null;
  source: AiSource;
  fallback_level: FallbackLevel;
  degraded: boolean;
  degrade_reason: string | null;
  provider_name: string;
  honest_label: string;
  usage: AiUsage;
  error_code: string | null;
  degrade_trail: DegradeTrailItem[];
  latency_ms: number;
}

export async function runWithTimeout<T>(
  taskFn: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number
): Promise<T> {
  const controller = new AbortController();
  let timerId: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timerId = setTimeout(() => {
      controller.abort();
      reject(new TimeoutError(timeoutMs));
    }, Math.max(1, timeoutMs));
  });

  try {
    return await Promise.race([taskFn(controller.signal), timeoutPromise]);
  } finally {
    if (timerId !== undefined) {
      clearTimeout(timerId);
    }
  }
}

export function classifyDegradeTrigger(
  errOrResult: unknown
): { trigger: DegradeTrigger; reason: string; errorCode: string } {
  if (errOrResult instanceof TimeoutError) {
    return {
      trigger: 'timeout',
      reason: errOrResult.message,
      errorCode: 'TIMEOUT',
    };
  }

  if (errOrResult instanceof Error) {
    if (errOrResult.name === 'AbortError' || /timeout|timed out/i.test(errOrResult.message)) {
      return {
        trigger: 'timeout',
        reason: errOrResult.message || '执行超时',
        errorCode: 'TIMEOUT',
      };
    }
    return {
      trigger: 'error',
      reason: errOrResult.message || '执行发生异常',
      errorCode: 'EXECUTION_ERROR',
    };
  }

  if (errOrResult && typeof errOrResult === 'object') {
    const res = errOrResult as ProviderExecutionResult<unknown>;
    const trigger: DegradeTrigger =
      res.trigger ??
      (res.error_code === 'ENDPOINT_UNCONFIGURED' || res.error_code === 'UNCONFIGURED'
        ? 'unconfigured'
        : res.error_code === 'TIMEOUT'
          ? 'timeout'
          : res.source === 'unavailable'
            ? 'unavailable'
            : 'error');

    const reason =
      res.error_message ||
      `${DEGRADE_TRIGGER_LABELS[trigger]}${res.error_code ? ` (${res.error_code})` : ''}`;

    return {
      trigger,
      reason,
      errorCode: res.error_code ?? trigger.toUpperCase(),
    };
  }

  return {
    trigger: 'error',
    reason: '未知异常',
    errorCode: 'UNKNOWN_ERROR',
  };
}

/**
 * 四级降级执行器（定义见 FALLBACK_LEVEL_LABELS）：
 * L0 主力 -> L1 异构备用 -> L2 缓存/本地确定性/手动终局；L3 由网关配额检查产生。
 * 支持四种触发：timeout / error / unavailable / unconfigured
 */
export async function executeWithFallback<TData = unknown>(
  options: FallbackExecutionOptions<TData>
): Promise<FallbackExecutionOutcome<TData>> {
  const startMs = Date.now();
  const trail: DegradeTrailItem[] = [];
  const levels: Array<'L0' | 'L1' | 'L2'> = ['L0', 'L1', 'L2'];

  for (const level of levels) {
    const handler = options.handlers[level];
    if (!handler) {
      if (level === 'L0') {
        trail.push({
          level: 'L0',
          trigger: 'unconfigured',
          reason: `${DEGRADE_TRIGGER_LABELS.unconfigured}：未注册主服务提供方`,
        });
      }
      continue;
    }

    if (handler.isConfigured && !handler.isConfigured()) {
      trail.push({
        level,
        trigger: 'unconfigured',
        reason: `${DEGRADE_TRIGGER_LABELS.unconfigured}：${handler.name} 未配置`,
        provider: handler.name,
      });
      continue;
    }

    try {
      const result = await runWithTimeout(
        (signal) => handler.execute(signal),
        options.timeoutMs
      );

      if (result.ok) {
        const degraded = level !== 'L0' || trail.length > 0;
        const primaryDegrade = trail[0];
        const degradeReason = degraded
          ? primaryDegrade
            ? `[${primaryDegrade.trigger}] ${primaryDegrade.reason} -> 降级至 ${FALLBACK_LEVEL_LABELS[level]}`
            : `降级至 ${FALLBACK_LEVEL_LABELS[level]}`
          : null;

        return {
          ok: true,
          data: result.data,
          source: result.source,
          fallback_level: level,
          degraded,
          degrade_reason: degradeReason,
          provider_name: handler.name,
          honest_label:
            result.honest_label ??
            (result.source === 'external_model'
              ? `外部模型服务 (${handler.name})`
              : FALLBACK_LEVEL_LABELS[level]),
          usage: {
            units: result.usage?.units ?? 1,
            estimated_cost_cny: result.usage?.estimated_cost_cny ?? 0,
          },
          error_code: result.error_code ?? null,
          degrade_trail: trail,
          latency_ms: Math.max(0, Date.now() - startMs),
        };
      }

      const classified = classifyDegradeTrigger(result);
      trail.push({
        level,
        trigger: classified.trigger,
        reason: classified.reason,
        provider: handler.name,
      });
    } catch (err) {
      const classified = classifyDegradeTrigger(err);
      trail.push({
        level,
        trigger: classified.trigger,
        reason: classified.reason,
        provider: handler.name,
      });
    }
  }

  // Terminal manual / self-check fallback: level L2 per plan 5.5.
  const terminal = options.handlers.terminal();
  const firstTrail = trail[0];
  const lastTrail = trail[trail.length - 1];
  const summaryReason = firstTrail
    ? `[${firstTrail.trigger}] ${firstTrail.reason} -> 降级至 ${FALLBACK_LEVEL_LABELS.L2}（手动/自评）`
    : terminal.reason ?? `降级至 ${FALLBACK_LEVEL_LABELS.L2}（手动/自评）`;

  return {
    ok: terminal.ok,
    data: terminal.data,
    source: terminal.source,
    fallback_level: 'L2',
    degraded: true,
    degrade_reason: summaryReason,
    provider_name: terminal.provider_name,
    honest_label: terminal.honest_label,
    usage: terminal.usage,
    error_code: terminal.error_code ?? (lastTrail ? lastTrail.trigger.toUpperCase() : 'FALLBACK_L2_MANUAL'),
    degrade_trail: trail,
    latency_ms: Math.max(0, Date.now() - startMs),
  };
}

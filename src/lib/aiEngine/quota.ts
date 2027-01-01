import type { AiResponse, AiSource, AiTaskType, FallbackLevel } from './types';

export type TaskQuotaLimits = Record<AiTaskType, number>;

export const DEFAULT_DAILY_QUOTA_LIMITS: TaskQuotaLimits = {
  ocr: 30,
  diagnose: 50,
  generate_variant: 40,
  verify: 200,
  grade: 200,
};

export const DEFAULT_DAILY_BUDGET_LIMIT_CNY = 2.0;

export interface QuotaManagerConfig {
  dailyTaskLimits?: Partial<TaskQuotaLimits>;
  dailyBudgetLimitCny?: number;
  budgetWarningRatio?: number;
  nowProvider?: () => Date;
}

export interface UsageLedgerEntry {
  id: string;
  timestamp: string;
  date: string; // YYYY-MM-DD
  user_id: string;
  idempotency_key: string;
  task: AiTaskType;
  source: AiSource;
  provider_name: string;
  fallback_level: FallbackLevel;
  degraded: boolean;
  degrade_reason: string | null;
  units: number;
  estimated_cost_cny: number;
  latency_ms: number;
  status: 'succeeded' | 'degraded' | 'blocked_quota' | 'blocked_budget' | 'failed';
  domain_warning?: boolean;
  domain_warning_type?: string | null;
}

export interface QuotaCheckResult {
  allowed: boolean;
  reason: 'ok' | 'quota_exceeded' | 'budget_circuit_open';
  message: string;
  remaining_units: number;
  used_units: number;
  limit_units: number;
  daily_cost_cny: number;
  daily_budget_limit_cny: number;
  budget_state: 'normal' | 'warning' | 'circuit_open';
}

export interface SerializedQuotaState {
  schema_version: 'ai-quota-ledger-v1';
  daily_task_limits: TaskQuotaLimits;
  daily_budget_limit_cny: number;
  ledger: UsageLedgerEntry[];
  idempotency_cache: Record<string, AiResponse<unknown>>;
}

function getDateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function buildCacheKey(userId: string, idempotencyKey: string): string {
  return `${userId}::${idempotencyKey}`;
}

export class QuotaManager {
  private readonly dailyTaskLimits: TaskQuotaLimits;
  private readonly dailyBudgetLimitCny: number;
  private readonly budgetWarningRatio: number;
  private readonly nowProvider: () => Date;
  private ledger: UsageLedgerEntry[] = [];
  private idempotencyCache = new Map<string, AiResponse<unknown>>();
  private seq = 0;

  constructor(config: QuotaManagerConfig = {}) {
    this.dailyTaskLimits = {
      ...DEFAULT_DAILY_QUOTA_LIMITS,
      ...(config.dailyTaskLimits ?? {}),
    };
    this.dailyBudgetLimitCny =
      config.dailyBudgetLimitCny ?? DEFAULT_DAILY_BUDGET_LIMIT_CNY;
    this.budgetWarningRatio = config.budgetWarningRatio ?? 0.75;
    this.nowProvider = config.nowProvider ?? (() => new Date());
  }

  private getTodayKey(): string {
    return getDateKey(this.nowProvider());
  }

  getDailyTaskUsed(task: AiTaskType, userId = 'anonymous', dateKey?: string): number {
    const targetDate = dateKey ?? this.getTodayKey();
    return this.ledger
      .filter(
        (entry) =>
          entry.date === targetDate &&
          entry.user_id === userId &&
          entry.task === task &&
          entry.status !== 'blocked_quota' &&
          entry.status !== 'blocked_budget'
      )
      .reduce((sum, entry) => sum + entry.units, 0);
  }

  getDailyTotalCostCny(dateKey?: string): number {
    const targetDate = dateKey ?? this.getTodayKey();
    const total = this.ledger
      .filter((entry) => entry.date === targetDate)
      .reduce((sum, entry) => sum + entry.estimated_cost_cny, 0);
    return Number(total.toFixed(6));
  }

  checkQuota(task: AiTaskType, userId = 'anonymous'): QuotaCheckResult {
    const today = this.getTodayKey();
    const limitUnits = this.dailyTaskLimits[task];
    const usedUnits = this.getDailyTaskUsed(task, userId, today);
    const remainingUnits = Math.max(0, limitUnits - usedUnits);
    const dailyCostCny = this.getDailyTotalCostCny(today);

    const budgetCircuitOpen =
      this.dailyBudgetLimitCny <= 0 || dailyCostCny >= this.dailyBudgetLimitCny;
    const budgetState: QuotaCheckResult['budget_state'] = budgetCircuitOpen
      ? 'circuit_open'
      : dailyCostCny >= this.dailyBudgetLimitCny * this.budgetWarningRatio
        ? 'warning'
        : 'normal';

    if (budgetCircuitOpen) {
      return {
        allowed: false,
        reason: 'budget_circuit_open',
        message: `今日成本已达熔断上限 (¥${dailyCostCny.toFixed(4)} / ¥${this.dailyBudgetLimitCny.toFixed(4)})，已触发预算熔断`,
        remaining_units: remainingUnits,
        used_units: usedUnits,
        limit_units: limitUnits,
        daily_cost_cny: dailyCostCny,
        daily_budget_limit_cny: this.dailyBudgetLimitCny,
        budget_state: 'circuit_open',
      };
    }

    if (usedUnits >= limitUnits) {
      return {
        allowed: false,
        reason: 'quota_exceeded',
        message: `任务 ${task} 今日配额已耗尽 (${usedUnits}/${limitUnits})`,
        remaining_units: 0,
        used_units: usedUnits,
        limit_units: limitUnits,
        daily_cost_cny: dailyCostCny,
        daily_budget_limit_cny: this.dailyBudgetLimitCny,
        budget_state: budgetState,
      };
    }

    return {
      allowed: true,
      reason: 'ok',
      message: '配额与预算校验通过',
      remaining_units: remainingUnits,
      used_units: usedUnits,
      limit_units: limitUnits,
      daily_cost_cny: dailyCostCny,
      daily_budget_limit_cny: this.dailyBudgetLimitCny,
      budget_state: budgetState,
    };
  }

  getCachedResponse<TData = unknown>(
    idempotencyKey: string,
    userId = 'anonymous'
  ): AiResponse<TData> | null {
    const key = buildCacheKey(userId, idempotencyKey);
    const cached = this.idempotencyCache.get(key);
    if (!cached) return null;
    return {
      ...(cached as AiResponse<TData>),
      cached: true,
    };
  }

  cacheResponse<TData = unknown>(
    idempotencyKey: string,
    response: AiResponse<TData>,
    userId = 'anonymous'
  ): void {
    const key = buildCacheKey(userId, idempotencyKey);
    this.idempotencyCache.set(key, { ...response });
  }

  recordUsage(input: {
    user_id?: string;
    idempotency_key: string;
    task: AiTaskType;
    source: AiSource;
    provider_name: string;
    fallback_level: FallbackLevel;
    degraded: boolean;
    degrade_reason: string | null;
    units: number;
    estimated_cost_cny: number;
    latency_ms: number;
    status: UsageLedgerEntry['status'];
    domain_warning?: boolean;
    domain_warning_type?: string | null;
  }): UsageLedgerEntry {
    const now = this.nowProvider();
    this.seq += 1;
    const entry: UsageLedgerEntry = {
      id: `ledger-${now.getTime()}-${this.seq}`,
      timestamp: now.toISOString(),
      date: getDateKey(now),
      user_id: input.user_id ?? 'anonymous',
      idempotency_key: input.idempotency_key,
      task: input.task,
      source: input.source,
      provider_name: input.provider_name,
      fallback_level: input.fallback_level,
      degraded: input.degraded,
      degrade_reason: input.degrade_reason,
      units: Math.max(0, input.units),
      estimated_cost_cny: Number(Math.max(0, input.estimated_cost_cny).toFixed(6)),
      latency_ms: Math.max(0, Math.round(input.latency_ms)),
      status: input.status,
      ...(input.domain_warning
        ? {
            domain_warning: true,
            domain_warning_type: input.domain_warning_type ?? 'domain_expanded',
          }
        : {}),
    };
    this.ledger.push(entry);
    return entry;
  }

  getLedger(): UsageLedgerEntry[] {
    return this.ledger.map((e) => ({ ...e }));
  }

  getQuotaSummary(userId = 'anonymous'): {
    date: string;
    daily_cost_cny: number;
    daily_budget_limit_cny: number;
    tasks: Record<AiTaskType, { used: number; limit: number; remaining: number }>;
  } {
    const today = this.getTodayKey();
    const tasks: AiTaskType[] = ['ocr', 'diagnose', 'generate_variant', 'verify', 'grade'];
    const summary = {} as Record<AiTaskType, { used: number; limit: number; remaining: number }>;
    for (const task of tasks) {
      const used = this.getDailyTaskUsed(task, userId, today);
      const limit = this.dailyTaskLimits[task];
      summary[task] = {
        used,
        limit,
        remaining: Math.max(0, limit - used),
      };
    }
    return {
      date: today,
      daily_cost_cny: this.getDailyTotalCostCny(today),
      daily_budget_limit_cny: this.dailyBudgetLimitCny,
      tasks: summary,
    };
  }

  toJSON(): SerializedQuotaState {
    const cacheObj: Record<string, AiResponse<unknown>> = {};
    for (const [key, val] of this.idempotencyCache.entries()) {
      cacheObj[key] = val;
    }
    return {
      schema_version: 'ai-quota-ledger-v1',
      daily_task_limits: { ...this.dailyTaskLimits },
      daily_budget_limit_cny: this.dailyBudgetLimitCny,
      ledger: this.getLedger(),
      idempotency_cache: cacheObj,
    };
  }

  serialize(): string {
    return JSON.stringify(this.toJSON());
  }

  static deserialize(
    serialized: string,
    options?: Pick<QuotaManagerConfig, 'nowProvider' | 'budgetWarningRatio'>
  ): QuotaManager {
    const parsed = JSON.parse(serialized) as SerializedQuotaState;
    const manager = new QuotaManager({
      dailyTaskLimits: parsed.daily_task_limits,
      dailyBudgetLimitCny: parsed.daily_budget_limit_cny,
      nowProvider: options?.nowProvider,
      budgetWarningRatio: options?.budgetWarningRatio,
    });
    manager.ledger = Array.isArray(parsed.ledger)
      ? parsed.ledger.map((entry) => ({ ...entry }))
      : [];
    manager.seq = manager.ledger.length;
    if (parsed.idempotency_cache && typeof parsed.idempotency_cache === 'object') {
      for (const [k, v] of Object.entries(parsed.idempotency_cache)) {
        manager.idempotencyCache.set(k, v);
      }
    }
    return manager;
  }
}

import type {
  DifficultyTier,
  DomainWarning,
  ErrorReasonCategory,
  GradeSource,
  VerificationLevel,
  VerificationStatus,
} from '../../types/domain';

export type { DomainWarning };

export type AiTaskType =
  | 'ocr'
  | 'diagnose'
  | 'generate_variant'
  | 'verify'
  | 'grade';

export type AiSource = 'local_deterministic' | 'external_model' | 'unavailable';

export type FallbackLevel = 'L0' | 'L1' | 'L2' | 'L3';

export type DegradeTrigger = 'timeout' | 'error' | 'unavailable' | 'unconfigured';

export interface AiUsage {
  units: number;
  estimated_cost_cny: number;
}

export interface AiRequest<TPayload = unknown> {
  idempotency_key: string;
  task: AiTaskType;
  payload: TPayload;
  user_id?: string;
  timeout_ms?: number;
  timestamp?: string;
}

export interface DegradeTrailItem {
  level: FallbackLevel;
  trigger: DegradeTrigger;
  reason: string;
  provider?: string;
}

export interface AiResponse<TData = unknown> {
  idempotency_key: string;
  task: AiTaskType;
  ok: boolean;
  data: TData | null;
  source: AiSource;
  degraded: boolean;
  degrade_reason: string | null;
  fallback_level: FallbackLevel;
  provider_name: string;
  honest_label: string;
  latency_ms: number;
  usage: AiUsage;
  cached?: boolean;
  error_code?: string | null;
  degrade_trail?: DegradeTrailItem[];
}

export interface ProviderExecutionResult<TData = unknown> {
  ok: boolean;
  data: TData | null;
  source: AiSource;
  usage?: Partial<AiUsage>;
  honest_label?: string;
  error_code?: string | null;
  error_message?: string | null;
  trigger?: DegradeTrigger;
}

export interface ProviderAdapter {
  readonly name: string;
  readonly source: AiSource;
  readonly supportedTasks: readonly AiTaskType[];
  isConfigured(): boolean;
  execute<TPayload = unknown, TData = unknown>(
    request: AiRequest<TPayload>,
    signal?: AbortSignal
  ): Promise<ProviderExecutionResult<TData>>;
}

export type VerificationSpecLevel = 'A' | 'B' | 'C';

export interface SamplePointSpec {
  inputs: Record<string, number>;
  expected: number;
}

export interface VerificationSpec {
  task_type: string;
  symbols: string[];
  expr: string;
  expected_answer_sympy: string;
  constraints: string[];
  level: VerificationSpecLevel;
  domain?: string;
  options?: string[];
  numeric_expected?: number;
  numeric_candidate?: number;
  tolerance?: number;
  triangle_sides?: [number, number, number];
  triangle_angles_deg?: [number, number, number];
  probability_values?: number[];
  probability_must_sum_to_one?: boolean;
  sample_points?: SamplePointSpec[];
  params?: Record<string, number>;
}

export type OcrRiskCategory =
  | 'unmatched_bracket'
  | 'ambiguous_l1I'
  | 'ambiguous_0O'
  | 'nested_script'
  | 'latex_warning';

export interface OcrRiskSpan {
  start: number;
  end: number;
  text: string;
  category: OcrRiskCategory;
  severity: 'low' | 'medium' | 'high';
  reason: string;
  suggestion?: string;
}

export interface OcrResult {
  raw_text: string | null;
  confidence: number | null;
  risk_spans: OcrRiskSpan[];
  status: 'recognized' | 'unavailable' | 'failed' | 'manual_fallback';
  manual_input_required?: boolean;
  fallback_guide?: string;
}

export interface OcrPayload {
  image_base64?: string;
  image_sha256?: string;
  mime_type?: 'image/png' | 'image/jpeg' | 'image/webp';
  subject?: string;
}

export interface DiagnosePayload {
  problem_id?: string;
  stem: string;
  knowledge_node_id?: string;
  my_answer?: string;
  correct_answer?: string;
  user_note?: string;
}

export interface DiagnosisResult {
  knowledge_node_id: string;
  chapter_id: string;
  error_reason_category: ErrorReasonCategory;
  confidence: number;
  confidence_band: 'low' | 'medium' | 'high';
  evidence: string[];
  suggestions: string[];
  label: string;
  is_ai_generated: boolean;
}

export interface GenerateVariantPayload {
  problem_id?: string;
  knowledge_node_id: string;
  tier: DifficultyTier;
  stem?: string;
  seed?: number;
  variant_index?: number;
}

export interface GeneratedVariantResult {
  knowledge_node_id: string;
  chapter_id: string;
  tier: DifficultyTier;
  tier_label: string;
  stem: string;
  hint: string;
  hint_step_1: string;
  hint_step_2: string;
  solution: string;
  answer: string;
  verification_spec: VerificationSpec;
  origin_tag: 'rule_generated' | 'external_model' | 'local_template_fallback';
  label: string;
  is_ai_generated: boolean;
}

export interface VerifyPayload {
  verification_spec: VerificationSpec;
  stem?: string;
  hint?: string;
  solution?: string;
  answer?: string;
  knowledge_node_id?: string;
}

export interface RuleCheckItem {
  name: string;
  passed: boolean;
  detail: string;
}

export interface VerifyResult {
  level: VerificationSpecLevel;
  verification_level: VerificationLevel;
  status: VerificationStatus;
  passed_checks: boolean;
  checks: RuleCheckItem[];
  errors: string[];
  warnings: string[];
  engine: string;
  honest_note: string;
  latency_ms: number;
  domain_warning?: DomainWarning | null;
}

export interface GradePayload {
  variant_id?: string;
  knowledge_node_id?: string;
  verification_spec?: VerificationSpec;
  expected_answer: string;
  expected_answer_sympy?: string;
  user_answer: string;
  student_answer?: string;
  symbols?: string[];
  constraints?: string[];
  domain?: string;
  tolerance?: number;
  enable_domain_check?: boolean;
}

export interface GradeResult {
  verdict: 'correct' | 'incorrect' | 'uncertain';
  grade_source: GradeSource;
  is_certain: boolean;
  feedback: string;
  fallback_self_check_required: boolean;
  domain_warning?: DomainWarning | null;
  domain_note?: string | null;
  checks_detail?: Record<string, unknown>;
}

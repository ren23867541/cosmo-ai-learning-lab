export type DifficultyTier = 'L1' | 'L2' | 'L3' | 'L4';

export type OcrStatus =
  | 'ocr_pending'
  | 'user_confirmed'
  | 'manual_input'
  | 'ocr_failed';

export type VerificationLevel =
  | 'A_SYMBOLIC'
  | 'B_RULE'
  | 'C_HUMAN_REVIEW'
  | 'MOCK_TEMPLATE';

export type VerificationStatus =
  | 'passed'
  | 'failed'
  | 'timeout'
  | 'uncertain'
  | 'format_only'
  | 'unverified_mock';

export type MasteryStatus =
  | 'unassessed'
  | 'learning'
  | 'consolidating'
  | 'mastered';

export type ReliabilityLevel = 'insufficient' | 'low' | 'medium' | 'high';

export type GradeSource =
  | 'sympy_a'
  | 'rule_b'
  | 'self_checked_fallback'
  | 'self_checked_phase1';

export interface DomainWarning {
  type: 'domain_expanded' | string;
  message: string;
  student_domain?: string;
  expected_domain?: string;
  lost_restrictions?: string[];
}

export type ErrorReasonCategory =
  | '概念理解偏差'
  | '公式/定理记错或漏条件'
  | '代数/符号计算失误'
  | '审题漏看定义域或约束'
  | '分类讨论不完整'
  | '解题思路断层'
  | '其他原因';

export interface KnowledgeChapter {
  id: string;
  name: string;
  shortName: string;
  isFallback?: boolean;
  sortOrder: number;
}

export interface KnowledgeNode {
  id: string;
  subject: string;
  chapter_id: string;
  chapter_name: string;
  name: string;
  description: string;
  primary_verification_level: VerificationLevel;
  is_fallback: boolean;
  sort_order: number;
}

export interface UserProfile {
  id: string;
  user_id: string;
  nickname: string;
  email: string;
  grade: '高一' | '高二' | '高三' | '其他';
  age_band: 'under_14' | '14_to_18' | 'adult';
  guardian_notice_acknowledged: boolean;
  image_retention_days: 1 | 7 | 30 | 90;
  long_term_memory_enabled: boolean;
  auth_mode: 'demo_local' | 'supabase_auth';
  created_at: string;
  updated_at: string;
}

export interface WrongProblem {
  id: string;
  user_id: string;
  subject: string;
  chapter_id: string;
  knowledge_node_id: string;
  stem: string;
  ocr_raw: string | null;
  ocr_status: OcrStatus;
  stem_version: number;
  my_answer: string;
  correct_answer: string;
  error_reason_category: ErrorReasonCategory;
  error_reason_detail: string;
  error_reason_source: 'user_edited' | 'ai_inferred';
  difficulty: DifficultyTier;
  image_preview_data_url: string | null;
  image_path: string | null;
  image_deleted_at: string | null;
  review_stage: number; // 0 -> 1d -> 3d -> 7d -> 14d (0..4)
  next_review_at: string | null;
  last_practiced_at: string | null;
  last_attempt_correct: boolean | null;
  is_demo_seed: boolean;
  created_at: string;
  updated_at: string;
}

export interface VariantItem {
  id: string;
  user_id: string;
  problem_id: string;
  knowledge_node_id: string;
  tier: DifficultyTier;
  tier_label: string;
  stem: string;
  hint_step_1: string;
  hint_step_2: string;
  solution_steps: string;
  reference_answer: string;
  verification_level: VerificationLevel;
  verification_status: VerificationStatus;
  is_mock_template: boolean;
  user_dispute_flag: boolean;
  created_at: string;
}

export interface PracticeAttempt {
  id: string;
  user_id: string;
  problem_id: string;
  variant_id: string;
  knowledge_node_id: string;
  tier: DifficultyTier;
  user_answer: string;
  is_correct: boolean;
  grade_source: GradeSource;
  verification_level: VerificationLevel;
  domain_warning?: DomainWarning | null;
  hint_level_used: 0 | 1 | 2;
  viewed_full_solution: boolean;
  elapsed_seconds: number;
  suspicious_fast: boolean;
  evidence_weight: number;
  created_at: string;
}

export interface UserKnowledgeState {
  knowledge_node_id: string;
  status: MasteryStatus;
  reliability: ReliabilityLevel;
  point_estimate: number;
  lower_bound: number;
  effective_sample_count: number;
  effective_weight_sum: number;
  distinct_success_days: number;
  ab_verified_l2_plus_count: number;
  domain_warning_count?: number;
  capped_by_self_assessment: boolean;
  updated_at: string;
}

export type KnowledgeRelationType = 'prerequisite' | 'related' | 'confusable';

export interface KnowledgeRelation {
  id: string;
  user_id: string | null;
  source_node_id: string;
  target_node_id: string;
  relation_type: KnowledgeRelationType;
  weight: number;
  rationale: string;
  is_system: boolean;
  created_at: string;
  updated_at: string;
}

export type ProblemLinkRole = 'primary' | 'secondary' | 'prerequisite_gap';

export interface ProblemKnowledgeLink {
  id: string;
  user_id: string;
  problem_id: string;
  knowledge_node_id: string;
  link_role: ProblemLinkRole;
  note: string;
  created_at: string;
  /** True when auto-derived from WrongProblem.knowledge_node_id */
  is_derived_primary?: boolean;
}

export interface KnowledgeGraphNodeSnapshot {
  node: KnowledgeNode;
  state: UserKnowledgeState;
  primaryProblemIds: string[];
  secondaryProblemIds: string[];
  prerequisiteGapProblemIds: string[];
  linkedProblemIds: string[];
  linkedProblemCount: number;
  dueProblemCount: number;
  incomingRelationCount: number;
  outgoingRelationCount: number;
  weakPrerequisiteIds: string[];
  isWeakRoot: boolean;
  layoutX: number;
  layoutY: number;
}

export interface KnowledgeGraphSnapshot {
  nodes: KnowledgeGraphNodeSnapshot[];
  relations: KnowledgeRelation[];
  links: ProblemKnowledgeLink[];
  summary: {
    totalNodes: number;
    masteredCount: number;
    consolidatingCount: number;
    learningCount: number;
    unassessedCount: number;
    totalRelations: number;
    customRelationCount: number;
    linkedProblemCount: number;
    secondaryLinkCount: number;
    weakRootNodeIds: string[];
  };
}

export interface CosmoStoreData {
  schema_version: 'cosmo-3-phase1-v1';
  profile: UserProfile;
  wrong_problems: WrongProblem[];
  attempts: PracticeAttempt[];
  disputed_variant_ids: string[];
  custom_relations?: KnowledgeRelation[];
  problem_knowledge_links?: ProblemKnowledgeLink[];
  updated_at: string;
}

export interface ProblemFilterOptions {
  query: string;
  chapterId: string; // 'all' or chapter_id
  knowledgeNodeId: string; // 'all' or node id
  masteryStatus: MasteryStatus | 'all';
}

export type ActiveTab = 'home' | 'core' | 'lab' | 'knowledge' | 'account';

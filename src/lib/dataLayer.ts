import { createInitialStoreData } from '../data/seedData';
import {
  addWrongProblem,
  deleteProblemImageOnly,
  deleteWrongProblem,
  filterProblems,
  getDueReviewProblems,
  loadStore,
  mergeImportedData,
  recordPracticeAttempt,
  saveStore,
  updateProfile,
  updateWrongProblem,
  type CreateProblemInput,
  type ImportPreviewResult,
  type RecordAttemptInput,
  type StorageLike,
} from './storage';
import {
  addCustomRelation,
  buildKnowledgeGraphSnapshot,
  deriveAllProblemLinks,
  linkProblemToKnowledgeNode,
  mergeKnowledgeRelations,
  removeCustomRelation,
  unlinkProblemFromKnowledgeNode,
  type CreateRelationInput,
  type LinkProblemInput,
} from './knowledgeGraph';
import type {
  CosmoStoreData,
  KnowledgeGraphSnapshot,
  KnowledgeRelation,
  PracticeAttempt,
  ProblemFilterOptions,
  ProblemKnowledgeLink,
  UserKnowledgeState,
  UserProfile,
  WrongProblem,
} from '../types/domain';

export type WrongProblemPatch = Partial<
  Pick<
    WrongProblem,
    | 'subject'
    | 'knowledge_node_id'
    | 'stem'
    | 'ocr_status'
    | 'my_answer'
    | 'correct_answer'
    | 'error_reason_category'
    | 'error_reason_detail'
    | 'error_reason_source'
    | 'difficulty'
    | 'image_preview_data_url'
    | 'image_deleted_at'
  >
>;

/**
 * 错题档案统一数据仓库接口
 * 字段与云端 `public.wrong_problems`（supabase/migrations/0001_init.sql）保持对齐：
 * id / user_id / subject / chapter_id / knowledge_node_id / stem / ocr_raw / ocr_status /
 * stem_version / my_answer / correct_answer / error_reason_category / error_reason_detail /
 * error_reason_source / difficulty / image_path / image_deleted_at / review_stage /
 * next_review_at / last_practiced_at / last_attempt_correct / is_demo_seed / created_at / updated_at
 */
export interface WrongProblemRepository {
  list(
    filters?: ProblemFilterOptions,
    knowledgeStates?: Record<string, UserKnowledgeState>
  ): WrongProblem[];
  getById(problemId: string): WrongProblem | null;
  listDueForReview(now?: Date, limit?: number): WrongProblem[];
  create(input: CreateProblemInput, now?: Date): WrongProblem;
  update(problemId: string, patch: WrongProblemPatch, now?: Date): WrongProblem | null;
  deleteImageOnly(problemId: string, now?: Date): WrongProblem | null;
  remove(problemId: string, now?: Date): boolean;
}

/**
 * 练习记录统一数据仓库接口
 * 字段与云端 `public.attempts`（supabase/migrations/0001_init.sql）保持对齐：
 * id / user_id / problem_id / variant_id / knowledge_node_id / tier / user_answer /
 * is_correct / grade_source / verification_level / hint_level_used /
 * viewed_full_solution / elapsed_seconds / suspicious_fast / evidence_weight / created_at
 */
export interface AttemptRepository {
  listAll(): PracticeAttempt[];
  listByProblem(problemId: string): PracticeAttempt[];
  listByKnowledgeNode(knowledgeNodeId: string): PracticeAttempt[];
  record(
    input: RecordAttemptInput,
    now?: Date
  ): { attempt: PracticeAttempt; notice: string | null };
}

/**
 * 知识图谱统一数据仓库接口
 * 字段与云端 `public.knowledge_relations` / `public.problem_knowledge_links`
 * （supabase/migrations/0003_knowledge_graph.sql）保持 1:1 对齐
 */
export interface KnowledgeGraphRepository {
  listRelations(): KnowledgeRelation[];
  addRelation(input: CreateRelationInput, now?: Date): KnowledgeRelation;
  removeRelation(relationId: string, now?: Date): boolean;
  listProblemLinks(): ProblemKnowledgeLink[];
  linkProblem(input: LinkProblemInput, now?: Date): ProblemKnowledgeLink;
  unlinkProblem(linkId: string, now?: Date): boolean;
  buildSnapshot(
    knowledgeStates: Record<string, UserKnowledgeState>,
    now?: Date
  ): KnowledgeGraphSnapshot;
}

export interface CosmoDataLayer {
  readonly backend: 'local_storage' | 'supabase_gated';
  readonly backendLabel: string;
  readonly problems: WrongProblemRepository;
  readonly attempts: AttemptRepository;
  readonly graph: KnowledgeGraphRepository;
  getSnapshot(): CosmoStoreData;
  updateProfile(patch: Partial<UserProfile>, now?: Date): UserProfile;
  markVariantDisputed(variantId: string, now?: Date): string[];
  importSnapshot(preview: ImportPreviewResult, now?: Date): CosmoStoreData;
  resetToDemoSeed(now?: Date): CosmoStoreData;
  clearAllProblems(now?: Date): CosmoStoreData;
}

class LocalStoreStateHolder {
  private snapshot: CosmoStoreData;
  private readonly storage?: StorageLike;

  constructor(storage?: StorageLike, now = new Date()) {
    this.storage = storage;
    this.snapshot = loadStore(storage, now);
  }

  read(): CosmoStoreData {
    return this.snapshot;
  }

  commit(next: CosmoStoreData): CosmoStoreData {
    this.snapshot = next;
    saveStore(next, this.storage);
    return this.snapshot;
  }
}

export class LocalStorageWrongProblemRepository implements WrongProblemRepository {
  private readonly holder: LocalStoreStateHolder;

  constructor(holder: LocalStoreStateHolder) {
    this.holder = holder;
  }

  list(
    filters?: ProblemFilterOptions,
    knowledgeStates?: Record<string, UserKnowledgeState>
  ): WrongProblem[] {
    const problems = this.holder.read().wrong_problems;
    if (!filters) {
      return [...problems];
    }
    return filterProblems(problems, knowledgeStates ?? {}, filters);
  }

  getById(problemId: string): WrongProblem | null {
    return this.holder.read().wrong_problems.find((p) => p.id === problemId) ?? null;
  }

  listDueForReview(now = new Date(), limit = 5): WrongProblem[] {
    return getDueReviewProblems(this.holder.read().wrong_problems, now, limit);
  }

  create(input: CreateProblemInput, now = new Date()): WrongProblem {
    const { next, created } = addWrongProblem(this.holder.read(), input, now);
    this.holder.commit(next);
    return created;
  }

  update(problemId: string, patch: WrongProblemPatch, now = new Date()): WrongProblem | null {
    const existing = this.getById(problemId);
    if (!existing) return null;
    const next = updateWrongProblem(this.holder.read(), problemId, patch, now);
    this.holder.commit(next);
    return next.wrong_problems.find((p) => p.id === problemId) ?? null;
  }

  deleteImageOnly(problemId: string, now = new Date()): WrongProblem | null {
    const existing = this.getById(problemId);
    if (!existing) return null;
    const next = deleteProblemImageOnly(this.holder.read(), problemId, now);
    this.holder.commit(next);
    return next.wrong_problems.find((p) => p.id === problemId) ?? null;
  }

  remove(problemId: string, now = new Date()): boolean {
    const existing = this.getById(problemId);
    if (!existing) return false;
    const next = deleteWrongProblem(this.holder.read(), problemId, now);
    this.holder.commit(next);
    return true;
  }
}

export class LocalStorageAttemptRepository implements AttemptRepository {
  private readonly holder: LocalStoreStateHolder;

  constructor(holder: LocalStoreStateHolder) {
    this.holder = holder;
  }

  listAll(): PracticeAttempt[] {
    return [...this.holder.read().attempts];
  }

  listByProblem(problemId: string): PracticeAttempt[] {
    return this.holder.read().attempts.filter((a) => a.problem_id === problemId);
  }

  listByKnowledgeNode(knowledgeNodeId: string): PracticeAttempt[] {
    return this.holder.read().attempts.filter((a) => a.knowledge_node_id === knowledgeNodeId);
  }

  record(
    input: RecordAttemptInput,
    now = new Date()
  ): { attempt: PracticeAttempt; notice: string | null } {
    const res = recordPracticeAttempt(this.holder.read(), input, now);
    this.holder.commit(res.next);
    return { attempt: res.attempt, notice: res.notice };
  }
}

export class LocalStorageKnowledgeGraphRepository implements KnowledgeGraphRepository {
  private readonly holder: LocalStoreStateHolder;

  constructor(holder: LocalStoreStateHolder) {
    this.holder = holder;
  }

  listRelations(): KnowledgeRelation[] {
    return mergeKnowledgeRelations(this.holder.read().custom_relations ?? []);
  }

  addRelation(input: CreateRelationInput, now = new Date()): KnowledgeRelation {
    const { next, created } = addCustomRelation(this.holder.read(), input, now);
    this.holder.commit(next);
    return created;
  }

  removeRelation(relationId: string, now = new Date()): boolean {
    const { next, removed } = removeCustomRelation(this.holder.read(), relationId, now);
    if (removed) {
      this.holder.commit(next);
    }
    return removed;
  }

  listProblemLinks(): ProblemKnowledgeLink[] {
    const snap = this.holder.read();
    return deriveAllProblemLinks(snap.wrong_problems, snap.problem_knowledge_links ?? []);
  }

  linkProblem(input: LinkProblemInput, now = new Date()): ProblemKnowledgeLink {
    const { next, link } = linkProblemToKnowledgeNode(this.holder.read(), input, now);
    this.holder.commit(next);
    return link;
  }

  unlinkProblem(linkId: string, now = new Date()): boolean {
    const { next, removed } = unlinkProblemFromKnowledgeNode(this.holder.read(), linkId, now);
    if (removed) {
      this.holder.commit(next);
    }
    return removed;
  }

  buildSnapshot(
    knowledgeStates: Record<string, UserKnowledgeState>,
    now = new Date()
  ): KnowledgeGraphSnapshot {
    const snap = this.holder.read();
    return buildKnowledgeGraphSnapshot(
      snap.wrong_problems,
      knowledgeStates,
      snap.custom_relations ?? [],
      snap.problem_knowledge_links ?? [],
      now
    );
  }
}

/**
 * 创建本地 LocalStorage Data Layer（包装现有 src/lib/storage.ts，兼容 key: cosmo-3-phase1）
 */
export function createLocalDataLayer(storage?: StorageLike, now = new Date()): CosmoDataLayer {
  const holder = new LocalStoreStateHolder(storage, now);
  const problems = new LocalStorageWrongProblemRepository(holder);
  const attempts = new LocalStorageAttemptRepository(holder);
  const graph = new LocalStorageKnowledgeGraphRepository(holder);

  return {
    backend: 'local_storage',
    backendLabel: '本地存储模式（LocalStorage · 云端 Supabase 实现待安全门禁）',
    problems,
    attempts,
    graph,
    getSnapshot: () => holder.read(),
    updateProfile: (patch, at = new Date()) => {
      const next = updateProfile(holder.read(), patch, at);
      holder.commit(next);
      return next.profile;
    },
    markVariantDisputed: (variantId, at = new Date()) => {
      const current = holder.read();
      if (current.disputed_variant_ids.includes(variantId)) {
        return [...current.disputed_variant_ids];
      }
      const next: CosmoStoreData = {
        ...current,
        disputed_variant_ids: [...current.disputed_variant_ids, variantId],
        updated_at: at.toISOString(),
      };
      holder.commit(next);
      return [...next.disputed_variant_ids];
    },
    importSnapshot: (preview, at = new Date()) => {
      const next = mergeImportedData(holder.read(), preview, at);
      return holder.commit(next);
    },
    resetToDemoSeed: (at = new Date()) => {
      const fresh = createInitialStoreData(at);
      return holder.commit(fresh);
    },
    clearAllProblems: (at = new Date()) => {
      const current = holder.read();
      const next: CosmoStoreData = {
        ...current,
        wrong_problems: [],
        attempts: [],
        disputed_variant_ids: [],
        problem_knowledge_links: [],
        updated_at: at.toISOString(),
      };
      return holder.commit(next);
    },
  };
}

/**
 * 云端 Supabase 仓库门禁声明（待门禁通过后实现真实网络同步）
 * 说明：
 * 1. 接口签名与云端 `public.wrong_problems` / `public.attempts` 表字段 1:1 对齐；
 * 2. Phase 2A 云端门禁（含 0003 增量迁移 + RLS + GRANT + 私有 Bucket Signed URL 验收）
 *    完成前，严禁写入真实学生生产数据；此处仅保留诚实门禁描述符，不含任何密钥或未验收写路径。
 */
export const SUPABASE_DATA_LAYER_GATE_STATUS = {
  ready: false as const,
  reason:
    '云端 Supabase 仓库实现待安全门禁（需先完成云端 RLS、表级 GRANT、私有 Bucket Signed URL 与匿名化合规验收）',
  alignedTables: [
    'public.wrong_problems',
    'public.attempts',
    'public.variants',
    'public.variant_verifications',
    'public.ai_usage_ledger',
    'public.knowledge_relations',
    'public.problem_knowledge_links',
  ] as const,
};

export function assertSupabaseDataLayerGate(): never {
  throw new Error(
    `[DATA_LAYER_GATED] ${SUPABASE_DATA_LAYER_GATE_STATUS.reason}`
  );
}

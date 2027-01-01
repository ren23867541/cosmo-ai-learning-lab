import { createInitialStoreData, DEMO_USER_ID } from '../data/seedData';
import { getKnowledgeNodeById, REVIEW_INTERVAL_DAYS } from '../data/taxonomy';
import { logError } from './errorLog';
import { computeAttemptEvidenceWeight, evaluateAllKnowledgeStates } from './mastery';
import { isCosmoV2Payload, migrateV2Payload } from './migrateV2';
import type {
  CosmoStoreData,
  DifficultyTier,
  DomainWarning,
  ErrorReasonCategory,
  GradeSource,
  KnowledgeRelation,
  OcrStatus,
  PracticeAttempt,
  ProblemFilterOptions,
  ProblemKnowledgeLink,
  UserKnowledgeState,
  UserProfile,
  VerificationLevel,
  WrongProblem,
} from '../types/domain';

export const STORAGE_KEY = 'cosmo-3-phase1';

export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function resolveStorage(storage?: StorageLike): StorageLike | null {
  if (storage) return storage;
  if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
    try {
      return globalThis.localStorage;
    } catch {
      return null;
    }
  }
  return null;
}

export function generateId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function loadStore(storage?: StorageLike, now = new Date()): CosmoStoreData {
  const store = resolveStorage(storage);
  if (!store) {
    return createInitialStoreData(now);
  }

  try {
    const raw = store.getItem(STORAGE_KEY);
    if (!raw) {
      const initial = createInitialStoreData(now);
      saveStore(initial, store);
      return initial;
    }
    const parsed = JSON.parse(raw) as Partial<CosmoStoreData>;
    if (!parsed || !Array.isArray(parsed.wrong_problems)) {
      throw new Error('Stored COSMO data structure is invalid');
    }
    const fallback = createInitialStoreData(now);
    return {
      schema_version: 'cosmo-3-phase1-v1',
      profile: {
        ...fallback.profile,
        ...(parsed.profile ?? {}),
      },
      wrong_problems: parsed.wrong_problems,
      attempts: Array.isArray(parsed.attempts) ? parsed.attempts : [],
      disputed_variant_ids: Array.isArray(parsed.disputed_variant_ids)
        ? parsed.disputed_variant_ids
        : [],
      custom_relations: Array.isArray(parsed.custom_relations)
        ? parsed.custom_relations
        : [],
      problem_knowledge_links: Array.isArray(parsed.problem_knowledge_links)
        ? parsed.problem_knowledge_links
        : [],
      updated_at: typeof parsed.updated_at === 'string' ? parsed.updated_at : now.toISOString(),
    };
  } catch (err) {
    logError('storage.loadStore', err);
    const initial = createInitialStoreData(now);
    saveStore(initial, store);
    return initial;
  }
}

export function saveStore(data: CosmoStoreData, storage?: StorageLike): boolean {
  const store = resolveStorage(storage);
  if (!store) return false;
  try {
    const payload: CosmoStoreData = {
      ...data,
      schema_version: 'cosmo-3-phase1-v1',
      updated_at: new Date().toISOString(),
    };
    store.setItem(STORAGE_KEY, JSON.stringify(payload));
    return true;
  } catch (err) {
    logError('storage.saveStore', err);
    return false;
  }
}

export interface CreateProblemInput {
  subject?: string;
  knowledge_node_id: string;
  stem: string;
  my_answer: string;
  correct_answer: string;
  error_reason_category: ErrorReasonCategory;
  error_reason_detail: string;
  error_reason_source?: 'user_edited' | 'ai_inferred';
  ocr_raw?: string | null;
  ocr_status?: OcrStatus;
  difficulty: DifficultyTier;
  image_preview_data_url?: string | null;
}

export function addWrongProblem(
  data: CosmoStoreData,
  input: CreateProblemInput,
  now = new Date()
): { next: CosmoStoreData; created: WrongProblem } {
  const node = getKnowledgeNodeById(input.knowledge_node_id);
  const nowIso = now.toISOString();
  const nextReview = new Date(now.getTime() + REVIEW_INTERVAL_DAYS[0] * 24 * 60 * 60 * 1000).toISOString();

  const created: WrongProblem = {
    id: generateId('prob'),
    user_id: data.profile.user_id || DEMO_USER_ID,
    subject: input.subject?.trim() || '高中数学',
    chapter_id: node.chapter_id,
    knowledge_node_id: node.id,
    stem: input.stem.trim(),
    ocr_raw: input.ocr_raw ?? null,
    ocr_status: input.ocr_status ?? 'manual_input',
    stem_version: 1,
    my_answer: input.my_answer.trim(),
    correct_answer: input.correct_answer.trim(),
    error_reason_category: input.error_reason_category,
    error_reason_detail: input.error_reason_detail.trim(),
    error_reason_source: input.error_reason_source ?? 'user_edited',
    difficulty: input.difficulty,
    image_preview_data_url: input.image_preview_data_url ?? null,
    image_path: null,
    image_deleted_at: null,
    review_stage: 0,
    next_review_at: nextReview,
    last_practiced_at: null,
    last_attempt_correct: null,
    is_demo_seed: false,
    created_at: nowIso,
    updated_at: nowIso,
  };

  const next: CosmoStoreData = {
    ...data,
    wrong_problems: [created, ...data.wrong_problems],
    updated_at: nowIso,
  };

  return { next, created };
}

export function updateWrongProblem(
  data: CosmoStoreData,
  problemId: string,
  patch: Partial<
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
  >,
  now = new Date()
): CosmoStoreData {
  const nowIso = now.toISOString();
  const updatedProblems = data.wrong_problems.map((problem) => {
    if (problem.id !== problemId) return problem;
    const nextNode = patch.knowledge_node_id
      ? getKnowledgeNodeById(patch.knowledge_node_id)
      : getKnowledgeNodeById(problem.knowledge_node_id);
    const stemChanged = typeof patch.stem === 'string' && patch.stem.trim() !== problem.stem;

    return {
      ...problem,
      ...patch,
      stem: typeof patch.stem === 'string' ? patch.stem.trim() : problem.stem,
      chapter_id: nextNode.chapter_id,
      knowledge_node_id: nextNode.id,
      stem_version: stemChanged ? problem.stem_version + 1 : problem.stem_version,
      updated_at: nowIso,
    };
  });

  const targetUpdated = updatedProblems.find((p) => p.id === problemId);
  const cleanedLinks =
    patch.knowledge_node_id && targetUpdated
      ? (data.problem_knowledge_links ?? []).filter(
          (l) =>
            !(l.problem_id === problemId && l.knowledge_node_id === targetUpdated.knowledge_node_id)
        )
      : data.problem_knowledge_links;

  return {
    ...data,
    wrong_problems: updatedProblems,
    ...(cleanedLinks !== undefined ? { problem_knowledge_links: cleanedLinks } : {}),
    updated_at: nowIso,
  };
}

export function deleteProblemImageOnly(
  data: CosmoStoreData,
  problemId: string,
  now = new Date()
): CosmoStoreData {
  return updateWrongProblem(
    data,
    problemId,
    {
      image_preview_data_url: null,
      image_deleted_at: now.toISOString(),
    },
    now
  );
}

export function deleteWrongProblem(
  data: CosmoStoreData,
  problemId: string,
  now = new Date()
): CosmoStoreData {
  return {
    ...data,
    wrong_problems: data.wrong_problems.filter((p) => p.id !== problemId),
    attempts: data.attempts.filter((a) => a.problem_id !== problemId),
    problem_knowledge_links: (data.problem_knowledge_links ?? []).filter(
      (l) => l.problem_id !== problemId
    ),
    updated_at: now.toISOString(),
  };
}

export interface RecordAttemptInput {
  problem_id: string;
  variant_id: string;
  tier: DifficultyTier;
  user_answer: string;
  is_correct: boolean;
  grade_source?: GradeSource;
  verification_level?: VerificationLevel;
  domain_warning?: DomainWarning | null;
  hint_level_used: 0 | 1 | 2;
  viewed_full_solution: boolean;
  elapsed_seconds: number;
}

export function recordPracticeAttempt(
  data: CosmoStoreData,
  input: RecordAttemptInput,
  now = new Date()
): {
  next: CosmoStoreData;
  attempt: PracticeAttempt;
  notice: string | null;
} {
  const problem = data.wrong_problems.find((p) => p.id === input.problem_id);
  if (!problem) {
    throw new Error(`Wrong problem not found: ${input.problem_id}`);
  }

  const nowIso = now.toISOString();
  const priorNodeAttempts = data.attempts.filter(
    (a) => a.knowledge_node_id === problem.knowledge_node_id
  );

  const effectiveVerificationLevel: VerificationLevel =
    input.verification_level ?? 'MOCK_TEMPLATE';
  const effectiveGradeSource: GradeSource =
    input.grade_source ?? 'self_checked_phase1';

  const draftAttempt = {
    variant_id: input.variant_id,
    tier: input.tier,
    is_correct: input.is_correct,
    verification_level: effectiveVerificationLevel,
    hint_level_used: input.hint_level_used,
    viewed_full_solution: input.viewed_full_solution,
    elapsed_seconds: Math.max(0, Math.round(input.elapsed_seconds)),
    created_at: nowIso,
  };

  const { weight, suspiciousFast, duplicateWithin24h } = computeAttemptEvidenceWeight(
    draftAttempt,
    priorNodeAttempts
  );

  const attempt: PracticeAttempt = {
    id: generateId('att'),
    user_id: data.profile.user_id || DEMO_USER_ID,
    problem_id: problem.id,
    variant_id: input.variant_id,
    knowledge_node_id: problem.knowledge_node_id,
    tier: input.tier,
    user_answer: input.user_answer.trim(),
    is_correct: input.is_correct,
    grade_source: effectiveGradeSource,
    verification_level: effectiveVerificationLevel,
    ...(input.domain_warning ? { domain_warning: input.domain_warning } : {}),
    hint_level_used: input.hint_level_used,
    viewed_full_solution: input.viewed_full_solution,
    elapsed_seconds: draftAttempt.elapsed_seconds,
    suspicious_fast: suspiciousFast,
    evidence_weight: weight,
    created_at: nowIso,
  };

  let notice: string | null = null;
  if (input.is_correct && input.viewed_full_solution) {
    notice = '提交前已查看完整解析，本次记录已保存轨迹，但正向掌握权重为 0。';
  } else if (suspiciousFast) {
    notice = '作答耗时过短，本次练习已记录轨迹，但按防刷题规则权重记为 0。';
  } else if (duplicateWithin24h) {
    notice = '同变式 24 小时内已计入过有效通过，重复提交不再累加掌握权重。';
  }

  // Advance review stage (1/3/7/14) only when valid independent correct; reset to 0 on wrong
  const canAdvanceReview =
    input.is_correct && !input.viewed_full_solution && !suspiciousFast && !duplicateWithin24h;
  const nextStage = !input.is_correct
    ? 0
    : canAdvanceReview
      ? Math.min(REVIEW_INTERVAL_DAYS.length, problem.review_stage + 1)
      : problem.review_stage;

  const intervalDays =
    REVIEW_INTERVAL_DAYS[Math.min(nextStage, REVIEW_INTERVAL_DAYS.length - 1)];
  const nextReviewAt = new Date(
    now.getTime() + intervalDays * 24 * 60 * 60 * 1000
  ).toISOString();

  const updatedProblems = data.wrong_problems.map((p) =>
    p.id === problem.id
      ? {
          ...p,
          review_stage: nextStage,
          next_review_at: nextReviewAt,
          last_practiced_at: nowIso,
          last_attempt_correct: input.is_correct,
          updated_at: nowIso,
        }
      : p
  );

  return {
    next: {
      ...data,
      wrong_problems: updatedProblems,
      attempts: [attempt, ...data.attempts],
      updated_at: nowIso,
    },
    attempt,
    notice,
  };
}

export function updateProfile(
  data: CosmoStoreData,
  patch: Partial<UserProfile>,
  now = new Date()
): CosmoStoreData {
  const nowIso = now.toISOString();
  return {
    ...data,
    profile: {
      ...data.profile,
      ...patch,
      updated_at: nowIso,
    },
    updated_at: nowIso,
  };
}

export function filterProblems(
  problems: WrongProblem[],
  knowledgeStates: Record<string, UserKnowledgeState>,
  filters: ProblemFilterOptions,
  problemLinks: ProblemKnowledgeLink[] = []
): WrongProblem[] {
  const q = filters.query.trim().toLowerCase();
  const linksByProblem = new Map<string, ProblemKnowledgeLink[]>();
  for (const link of problemLinks) {
    const arr = linksByProblem.get(link.problem_id) ?? [];
    arr.push(link);
    linksByProblem.set(link.problem_id, arr);
  }

  return problems.filter((problem) => {
    const extraLinks = linksByProblem.get(problem.id) ?? [];

    if (filters.knowledgeNodeId !== 'all') {
      const matchesPrimary = problem.knowledge_node_id === filters.knowledgeNodeId;
      const matchesExtra = extraLinks.some(
        (l) => l.knowledge_node_id === filters.knowledgeNodeId
      );
      if (!matchesPrimary && !matchesExtra) {
        return false;
      }
    } else if (filters.chapterId !== 'all') {
      const matchesPrimaryChapter = problem.chapter_id === filters.chapterId;
      const matchesExtraChapter = extraLinks.some(
        (l) => getKnowledgeNodeById(l.knowledge_node_id).chapter_id === filters.chapterId
      );
      if (!matchesPrimaryChapter && !matchesExtraChapter) {
        return false;
      }
    }
    if (filters.masteryStatus !== 'all') {
      const nodeState = knowledgeStates[problem.knowledge_node_id];
      const status = nodeState?.status ?? 'unassessed';
      if (status !== filters.masteryStatus) {
        return false;
      }
    }
    if (q) {
      const node = getKnowledgeNodeById(problem.knowledge_node_id);
      const linkedNodeNames = extraLinks.map((l) => getKnowledgeNodeById(l.knowledge_node_id).name);
      const haystack = [
        problem.stem,
        problem.my_answer,
        problem.correct_answer,
        problem.error_reason_category,
        problem.error_reason_detail,
        node.name,
        node.chapter_name,
        ...linkedNodeNames,
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}

export function getDueReviewProblems(
  problems: WrongProblem[],
  now = new Date(),
  limit = 5
): WrongProblem[] {
  const nowMs = now.getTime();
  return problems
    .filter((p) => {
      if (!p.next_review_at) return true;
      return new Date(p.next_review_at).getTime() <= nowMs;
    })
    .sort((a, b) => {
      const ta = a.next_review_at ? new Date(a.next_review_at).getTime() : 0;
      const tb = b.next_review_at ? new Date(b.next_review_at).getTime() : 0;
      return ta - tb;
    })
    .slice(0, limit);
}

export function computeKnowledgeSummaryFacts(
  problems: WrongProblem[],
  attempts: PracticeAttempt[],
  now = new Date()
): {
  totalProblems: number;
  recent7dIndependentAttempts: number;
  consolidatingOrMasteredNodes: number;
} {
  const sevenDaysAgoMs = now.getTime() - 7 * 24 * 60 * 60 * 1000;
  const recent7dIndependentAttempts = attempts.filter(
    (a) =>
      !a.viewed_full_solution &&
      !a.suspicious_fast &&
      new Date(a.created_at).getTime() >= sevenDaysAgoMs
  ).length;

  const states = evaluateAllKnowledgeStates(problems, attempts, now);
  const consolidatingOrMasteredNodes = Object.values(states).filter(
    (s) => s.status === 'consolidating' || s.status === 'mastered'
  ).length;

  return {
    totalProblems: problems.length,
    recent7dIndependentAttempts,
    consolidatingOrMasteredNodes,
  };
}

export function exportStoreToJson(data: CosmoStoreData): string {
  return JSON.stringify(
    {
      exported_at: new Date().toISOString(),
      ...data,
    },
    null,
    2
  );
}

export function exportStoreToMarkdown(data: CosmoStoreData): string {
  const lines: string[] = [
    '# COSMO 3.0 错题本导出',
    '',
    `> 导出时间：${new Date().toISOString()}  `,
    `> 错题总数：${data.wrong_problems.length} 道 · 练习记录：${data.attempts.length} 条`,
    '',
  ];

  for (const [idx, p] of data.wrong_problems.entries()) {
    const node = getKnowledgeNodeById(p.knowledge_node_id);
    lines.push(`## ${idx + 1}. ${node.name}${p.is_demo_seed ? '（示例）' : ''}`);
    lines.push(`- 章节：${node.chapter_name}`);
    lines.push(`- 难度：${p.difficulty} | 复练进度：${p.review_stage}/4`);
    lines.push(`- 题面：${p.stem}`);
    lines.push(`- 我的错解：${p.my_answer || '（未填）'}`);
    lines.push(`- 正确答案：${p.correct_answer || '（未填）'}`);
    lines.push(`- 错因：${p.error_reason_category} ${p.error_reason_detail ? `— ${p.error_reason_detail}` : ''}`);
    lines.push('');
  }

  return lines.join('\n');
}

export interface ImportPreviewResult {
  valid: boolean;
  error?: string;
  sourceFormat?: 'cosmo-3' | 'cosmo-v2' | 'wrong-problem-v1';
  warnings?: string[];
  incomingProblems: WrongProblem[];
  incomingAttempts: PracticeAttempt[];
  incomingCustomRelations?: KnowledgeRelation[];
  incomingProblemLinks?: ProblemKnowledgeLink[];
  newProblemCount: number;
  duplicateProblemCount: number;
}

export function parseImportJson(
  rawJson: string,
  existing: CosmoStoreData,
  now = new Date()
): ImportPreviewResult {
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    const existingIds = new Set(existing.wrong_problems.map((p) => p.id));

    // 1. Auto-detect COSMO 2.0 ({ version:'cosmo-v2', items:[...] } / array) or legacy wrong-problem-v1
    if (isCosmoV2Payload(parsed)) {
      const migrated = migrateV2Payload(parsed, {
        userId: existing.profile.user_id || DEMO_USER_ID,
        now,
      });
      const duplicateProblemCount = migrated.problems.filter((p) => existingIds.has(p.id)).length;
      const newProblemCount = migrated.problems.length - duplicateProblemCount;
      return {
        valid: true,
        sourceFormat: migrated.sourceFormat,
        warnings: migrated.warnings,
        incomingProblems: migrated.problems,
        incomingAttempts: migrated.attempts,
        newProblemCount,
        duplicateProblemCount,
      };
    }

    const obj = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
    const rawProblems = obj && Array.isArray(obj.wrong_problems)
      ? obj.wrong_problems
      : obj && Array.isArray(obj.problems)
        ? obj.problems
        : null;

    if (!rawProblems) {
      return {
        valid: false,
        error: 'JSON 中未找到 wrong_problems（3.0）或 cosmo-v2 / items（2.0）数组字段。',
        incomingProblems: [],
        incomingAttempts: [],
        newProblemCount: 0,
        duplicateProblemCount: 0,
      };
    }

    const nowIso = now.toISOString();

    const incomingProblems: WrongProblem[] = rawProblems
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item) => {
        const nodeId =
          typeof item.knowledge_node_id === 'string'
            ? getKnowledgeNodeById(item.knowledge_node_id).id
            : 'math-other-00';
        const node = getKnowledgeNodeById(nodeId);
        const stem =
          typeof item.stem === 'string'
            ? item.stem
            : typeof item.question === 'string'
              ? item.question
              : '';
        return {
          id: typeof item.id === 'string' && item.id.trim() ? item.id : generateId('imp'),
          user_id: existing.profile.user_id || DEMO_USER_ID,
          subject: typeof item.subject === 'string' ? item.subject : '高中数学',
          chapter_id: node.chapter_id,
          knowledge_node_id: node.id,
          stem: stem.trim() || '（导入题面为空）',
          ocr_raw: typeof item.ocr_raw === 'string' ? item.ocr_raw : null,
          ocr_status: 'manual_input',
          stem_version: typeof item.stem_version === 'number' ? item.stem_version : 1,
          my_answer: typeof item.my_answer === 'string' ? item.my_answer : '',
          correct_answer: typeof item.correct_answer === 'string' ? item.correct_answer : '',
          error_reason_category:
            typeof item.error_reason_category === 'string'
              ? (item.error_reason_category as ErrorReasonCategory)
              : '其他原因',
          error_reason_detail:
            typeof item.error_reason_detail === 'string' ? item.error_reason_detail : '',
          error_reason_source: 'user_edited',
          difficulty:
            item.difficulty === 'L1' ||
            item.difficulty === 'L2' ||
            item.difficulty === 'L3' ||
            item.difficulty === 'L4'
              ? item.difficulty
              : 'L2',
          image_preview_data_url:
            typeof item.image_preview_data_url === 'string'
              ? item.image_preview_data_url
              : null,
          image_path: typeof item.image_path === 'string' ? item.image_path : null,
          image_deleted_at:
            typeof item.image_deleted_at === 'string' ? item.image_deleted_at : null,
          review_stage:
            typeof item.review_stage === 'number'
              ? Math.max(0, Math.min(4, Math.floor(item.review_stage)))
              : 0,
          next_review_at:
            typeof item.next_review_at === 'string' ? item.next_review_at : nowIso,
          last_practiced_at:
            typeof item.last_practiced_at === 'string' ? item.last_practiced_at : null,
          last_attempt_correct:
            typeof item.last_attempt_correct === 'boolean' ? item.last_attempt_correct : null,
          is_demo_seed: Boolean(item.is_demo_seed),
          created_at: typeof item.created_at === 'string' ? item.created_at : nowIso,
          updated_at: typeof item.updated_at === 'string' ? item.updated_at : nowIso,
        };
      });

    const incomingAttempts: PracticeAttempt[] =
      obj && Array.isArray(obj.attempts)
        ? (obj.attempts.filter(
            (a): a is PracticeAttempt =>
              Boolean(a && typeof a === 'object' && typeof (a as PracticeAttempt).problem_id === 'string')
          ) as PracticeAttempt[])
        : [];

    const incomingCustomRelations: KnowledgeRelation[] =
      obj && Array.isArray(obj.custom_relations)
        ? (obj.custom_relations.filter(
            (r): r is KnowledgeRelation =>
              Boolean(
                r &&
                  typeof r === 'object' &&
                  typeof (r as KnowledgeRelation).source_node_id === 'string' &&
                  typeof (r as KnowledgeRelation).target_node_id === 'string' &&
                  !(r as KnowledgeRelation).is_system
              )
          ) as KnowledgeRelation[])
        : [];

    const incomingProblemLinks: ProblemKnowledgeLink[] =
      obj && Array.isArray(obj.problem_knowledge_links)
        ? (obj.problem_knowledge_links.filter(
            (l): l is ProblemKnowledgeLink =>
              Boolean(
                l &&
                  typeof l === 'object' &&
                  typeof (l as ProblemKnowledgeLink).problem_id === 'string' &&
                  typeof (l as ProblemKnowledgeLink).knowledge_node_id === 'string'
              )
          ) as ProblemKnowledgeLink[])
        : [];

    const duplicateProblemCount = incomingProblems.filter((p) => existingIds.has(p.id)).length;
    const newProblemCount = incomingProblems.length - duplicateProblemCount;

    return {
      valid: true,
      sourceFormat: 'cosmo-3',
      warnings: [],
      incomingProblems,
      incomingAttempts,
      incomingCustomRelations,
      incomingProblemLinks,
      newProblemCount,
      duplicateProblemCount,
    };
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? `JSON 解析失败：${err.message}` : 'JSON 解析失败',
      incomingProblems: [],
      incomingAttempts: [],
      newProblemCount: 0,
      duplicateProblemCount: 0,
    };
  }
}

export function mergeImportedData(
  existing: CosmoStoreData,
  preview: ImportPreviewResult,
  now = new Date()
): CosmoStoreData {
  if (!preview.valid) return existing;

  const existingProblemIds = new Set(existing.wrong_problems.map((p) => p.id));
  const newProblems = preview.incomingProblems.filter((p) => !existingProblemIds.has(p.id));

  const existingAttemptIds = new Set(existing.attempts.map((a) => a.id));
  const newAttempts = preview.incomingAttempts.filter((a) => !existingAttemptIds.has(a.id));

  const existingRelIds = new Set((existing.custom_relations ?? []).map((r) => r.id));
  const newRelations = (preview.incomingCustomRelations ?? []).filter(
    (r) => !existingRelIds.has(r.id)
  );

  const existingLinkKeys = new Set(
    (existing.problem_knowledge_links ?? []).map(
      (l) => `${l.problem_id}::${l.knowledge_node_id}`
    )
  );
  const newLinks = (preview.incomingProblemLinks ?? []).filter(
    (l) => !existingLinkKeys.has(`${l.problem_id}::${l.knowledge_node_id}`)
  );

  return {
    ...existing,
    wrong_problems: [...newProblems, ...existing.wrong_problems],
    attempts: [...newAttempts, ...existing.attempts],
    custom_relations: [...newRelations, ...(existing.custom_relations ?? [])],
    problem_knowledge_links: [...newLinks, ...(existing.problem_knowledge_links ?? [])],
    updated_at: now.toISOString(),
  };
}

import { DEMO_USER_ID } from '../data/seedData';
import {
  ERROR_REASON_CATEGORIES,
  getKnowledgeNodeById,
  KNOWLEDGE_NODES,
  REVIEW_INTERVAL_DAYS,
} from '../data/taxonomy';
import type {
  DifficultyTier,
  ErrorReasonCategory,
  PracticeAttempt,
  WrongProblem,
} from '../types/domain';

export const DEFAULT_MAX_IMAGE_DATA_URL_BYTES = 5 * 1024 * 1024; // 5 MB safety limit

export class V2MigrationError extends Error {
  readonly code: 'INVALID_JSON' | 'UNSUPPORTED_FORMAT';

  constructor(code: 'INVALID_JSON' | 'UNSUPPORTED_FORMAT', message: string) {
    super(message);
    this.name = 'V2MigrationError';
    this.code = code;
  }
}

export interface V2HistoryEntry {
  t?: number | string;
  ok?: boolean;
  level?: number;
  title?: string;
}

export interface V2RawItem {
  id?: number | string;
  subject?: string;
  grade?: string;
  point?: string;
  knowledge?: string;
  reason?: string;
  errorCause?: string;
  question?: string;
  note?: string;
  stem?: string;
  my?: string;
  answer?: string;
  correct?: string;
  image?: string;
  created?: number | string;
  done?: number;
  reviewStage?: number;
  attempts?: number;
  hits?: number;
  history?: V2HistoryEntry[];
  isSample?: boolean;
}

export interface MigrateV2Options {
  userId?: string;
  now?: Date;
  maxImageBytes?: number;
}

export interface V2MigrationResult {
  sourceFormat: 'cosmo-v2' | 'wrong-problem-v1';
  problems: WrongProblem[];
  attempts: PracticeAttempt[];
  warnings: string[];
  stats: {
    inputCount: number;
    migratedCount: number;
    mappedToCoreNodeCount: number;
    fallbackNodeCount: number;
    preservedImageCount: number;
    oversizedImageCount: number;
    duplicateIdCount: number;
    migratedAttemptCount: number;
  };
}

const V2_REASON_MAP: Record<string, ErrorReasonCategory> = {
  '公式适用条件混淆': '公式/定理记错或漏条件',
  '审题漏条件': '审题漏看定义域或约束',
  '计算失误': '代数/符号计算失误',
  '概念理解偏差': '概念理解偏差',
  '概念没懂': '概念理解偏差',
  '步骤跳步': '解题思路断层',
  '模型迁移困难': '解题思路断层',
};

const LEVEL_TO_TIER: DifficultyTier[] = ['L1', 'L2', 'L3', 'L4'];

const KNOWLEDGE_KEYWORD_RULES: Array<{ nodeId: string; test: (text: string) => boolean }> = [
  // Chapter 1: 导数
  { nodeId: 'math-deriv-02', test: (t) => t.includes('切线') },
  { nodeId: 'math-deriv-04', test: (t) => t.includes('极值') || t.includes('最值') && t.includes('导') },
  { nodeId: 'math-deriv-03', test: (t) => t.includes('单调') && (t.includes('导') || !t.includes('三角')) },
  { nodeId: 'math-deriv-01', test: (t) => t.includes('求导') || t.includes('导数') },

  // Chapter 2: 三角
  { nodeId: 'math-trig-01', test: (t) => t.includes('同角') || t.includes('诱导公式') },
  { nodeId: 'math-trig-02', test: (t) => t.includes('恒等变换') || t.includes('倍角') || t.includes('和差') },
  { nodeId: 'math-trig-03', test: (t) => t.includes('正弦定理') || t.includes('余弦定理') || t.includes('解三角形') },
  { nodeId: 'math-trig-04', test: (t) => t.includes('三角') && (t.includes('图像') || t.includes('周期') || t.includes('性质')) },

  // Chapter 3: 数列
  { nodeId: 'math-seq-04', test: (t) => t.includes('裂项') || t.includes('错位相减') },
  { nodeId: 'math-seq-03', test: (t) => (t.includes('sn') || t.includes('前n项和') || t.includes('前 n 项和')) && (t.includes('an') || t.includes('通项')) },
  { nodeId: 'math-seq-01', test: (t) => t.includes('等差') },
  { nodeId: 'math-seq-02', test: (t) => t.includes('等比') },

  // Chapter 4: 直线、圆与圆锥曲线
  { nodeId: 'math-conic-04', test: (t) => t.includes('弦长') || t.includes('中点弦') || t.includes('点差法') },
  { nodeId: 'math-conic-03', test: (t) => t.includes('联立') || t.includes('判别式') || t.includes('韦达') },
  { nodeId: 'math-conic-01', test: (t) => t.includes('点到直线') || t.includes('直线与圆') || t.includes('直线方程') },
  { nodeId: 'math-conic-02', test: (t) => t.includes('椭圆') || t.includes('双曲线') || t.includes('抛物线') || t.includes('圆锥曲线') },
];

export function isCosmoV2Payload(parsed: unknown): boolean {
  if (Array.isArray(parsed)) return true;
  if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    if (obj.version === 'cosmo-v2' && Array.isArray(obj.items)) return true;
    if (Array.isArray(obj.items) && !Array.isArray(obj.wrong_problems)) return true;
  }
  return false;
}

export function mapV2PointToKnowledgeNodeId(
  pointName: string,
  subject: string
): { nodeId: string; isFallback: boolean } {
  const normalizedSubject = normalizeSubject(subject);
  if (normalizedSubject !== '高中数学') {
    return { nodeId: 'math-other-00', isFallback: true };
  }

  const trimmed = pointName.trim();
  if (!trimmed) {
    return { nodeId: 'math-other-00', isFallback: true };
  }

  // Exact node ID match
  const exactById = KNOWLEDGE_NODES.find((n) => n.id === trimmed);
  if (exactById) {
    return { nodeId: exactById.id, isFallback: exactById.is_fallback };
  }

  // Exact node name match
  const exactByName = KNOWLEDGE_NODES.find((n) => n.name === trimmed);
  if (exactByName) {
    return { nodeId: exactByName.id, isFallback: exactByName.is_fallback };
  }

  // Keyword rule matching
  const lower = trimmed.toLowerCase();
  for (const rule of KNOWLEDGE_KEYWORD_RULES) {
    if (rule.test(lower)) {
      return { nodeId: rule.nodeId, isFallback: false };
    }
  }

  return { nodeId: 'math-other-00', isFallback: true };
}

function normalizeSubject(rawSubject?: string): string {
  const s = typeof rawSubject === 'string' ? rawSubject.trim() : '';
  if (!s || s === '数学' || s === '高中数学') return '高中数学';
  return s;
}

function mapV2Reason(rawReason?: string): ErrorReasonCategory {
  const r = typeof rawReason === 'string' ? rawReason.trim() : '';
  if (!r) return '其他原因';
  if ((ERROR_REASON_CATEGORIES as string[]).includes(r)) {
    return r as ErrorReasonCategory;
  }
  return V2_REASON_MAP[r] ?? '其他原因';
}

function parseTimestampToIso(rawTs: number | string | undefined, fallbackDate: Date): string {
  if (typeof rawTs === 'number' && Number.isFinite(rawTs) && rawTs > 0) {
    const d = new Date(rawTs);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  if (typeof rawTs === 'string' && rawTs.trim()) {
    const asNum = Number(rawTs);
    if (Number.isFinite(asNum) && asNum > 0) {
      const d = new Date(asNum);
      if (!Number.isNaN(d.getTime())) return d.toISOString();
    }
    const d = new Date(rawTs);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return fallbackDate.toISOString();
}

function detectLegacyV1(rawItems: unknown[], parsedRoot: unknown): boolean {
  if (
    parsedRoot &&
    typeof parsedRoot === 'object' &&
    !Array.isArray(parsedRoot) &&
    (parsedRoot as Record<string, unknown>).version === 'cosmo-v2'
  ) {
    return false;
  }
  if (rawItems.length === 0) return false;
  let v1Signals = 0;
  for (const entry of rawItems) {
    if (entry && typeof entry === 'object') {
      const obj = entry as Record<string, unknown>;
      if (typeof obj.note === 'string' && obj.question === undefined && obj.history === undefined) {
        v1Signals += 1;
      }
    }
  }
  return v1Signals > 0 && v1Signals === rawItems.length;
}

/**
 * Migrate already-parsed COSMO 2.0 (array or `{ version:'cosmo-v2', items:[...] }`)
 * or legacy `wrong-problem-v1` array into COSMO 3.0 `WrongProblem[]` and `PracticeAttempt[]`.
 */
export function migrateV2Payload(
  parsed: unknown,
  options: MigrateV2Options = {}
): V2MigrationResult {
  const now = options.now ?? new Date();
  const userId = options.userId || DEMO_USER_ID;
  const maxImageBytes = options.maxImageBytes ?? DEFAULT_MAX_IMAGE_DATA_URL_BYTES;

  let rawItems: unknown[] | null = null;
  if (Array.isArray(parsed)) {
    rawItems = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.items)) {
      rawItems = obj.items;
    }
  }

  if (!rawItems) {
    throw new V2MigrationError(
      'UNSUPPORTED_FORMAT',
      '无法识别为 COSMO 2.0 / wrong-problem-v1 格式（需要数组或含 items 数组的对象）。'
    );
  }

  const sourceFormat = detectLegacyV1(rawItems, parsed) ? 'wrong-problem-v1' : 'cosmo-v2';
  const warnings: string[] = [];
  const problems: WrongProblem[] = [];
  const attempts: PracticeAttempt[] = [];
  const seenIds = new Set<string>();

  let mappedToCoreNodeCount = 0;
  let fallbackNodeCount = 0;
  let preservedImageCount = 0;
  let oversizedImageCount = 0;
  let duplicateIdCount = 0;

  rawItems.forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      warnings.push(`第 ${idx + 1} 条记录不是有效对象，已跳过。`);
      return;
    }

    const raw = entry as V2RawItem;

    // 1. Stable ID & duplicate handling within payload
    const hasExplicitId =
      (typeof raw.id === 'number' && Number.isFinite(raw.id)) ||
      (typeof raw.id === 'string' && raw.id.trim().length > 0);
    let baseId = hasExplicitId
      ? `v2-${String(raw.id).trim()}`
      : `v2-legacy-${idx + 1}-${now.getTime()}`;

    if (seenIds.has(baseId)) {
      duplicateIdCount += 1;
      let suffix = 2;
      while (seenIds.has(`${baseId}-dup-${suffix}`)) {
        suffix += 1;
      }
      const nextId = `${baseId}-dup-${suffix}`;
      warnings.push(`检测到重复 ID (${String(raw.id)})，已重命名为 ${nextId} 以避免覆盖。`);
      baseId = nextId;
    }
    seenIds.add(baseId);

    // 2. Subject & knowledge node mapping
    const subject = normalizeSubject(raw.subject);
    const pointRaw =
      typeof raw.point === 'string'
        ? raw.point.trim()
        : typeof raw.knowledge === 'string'
          ? raw.knowledge.trim()
          : '';
    const { nodeId, isFallback } = mapV2PointToKnowledgeNodeId(pointRaw, subject);
    const node = getKnowledgeNodeById(nodeId);

    if (isFallback) {
      fallbackNodeCount += 1;
      if (subject !== '高中数学') {
        warnings.push(`记录 ${baseId} 学科为「${subject}」，已归入兜底考点 ${node.id}。`);
      } else if (pointRaw) {
        warnings.push(`记录 ${baseId} 考点「${pointRaw}」未匹配 16 核心考点，已归入兜底 ${node.id}。`);
      }
    } else {
      mappedToCoreNodeCount += 1;
    }

    // 3. Stem, answers, reason
    const stemRaw =
      typeof raw.question === 'string'
        ? raw.question
        : typeof raw.stem === 'string'
          ? raw.stem
          : typeof raw.note === 'string'
            ? raw.note
            : '';
    const stem = stemRaw.trim() || '（2.0 迁移：原题面为空）';

    const myAnswer =
      typeof raw.my === 'string'
        ? raw.my.trim()
        : typeof raw.answer === 'string'
          ? raw.answer.trim()
          : '';
    const correctAnswer = typeof raw.correct === 'string' ? raw.correct.trim() : '';

    const rawReason =
      typeof raw.reason === 'string'
        ? raw.reason.trim()
        : typeof raw.errorCause === 'string'
          ? raw.errorCause.trim()
          : '';
    const errorCategory = mapV2Reason(rawReason);

    const detailParts: string[] = [];
    if (pointRaw && isFallback) {
      detailParts.push(`原 2.0 考点：${pointRaw}`);
    }
    if (rawReason && rawReason !== errorCategory) {
      detailParts.push(`原 2.0 错因：${rawReason}`);
    }
    if (typeof raw.grade === 'string' && raw.grade.trim()) {
      detailParts.push(`原年级：${raw.grade.trim()}`);
    }
    const errorDetail = detailParts.join(' | ');

    // 4. Image data URL preservation with safety cap
    let imageDataUrl: string | null = null;
    if (typeof raw.image === 'string' && raw.image.trim().length > 0) {
      const trimmedImg = raw.image.trim();
      const byteLength = new TextEncoder().encode(trimmedImg).length;
      if (byteLength > maxImageBytes) {
        oversizedImageCount += 1;
        warnings.push(
          `记录 ${baseId} 原图体积 (${Math.round(byteLength / 1024)} KB) 超出安全上限 (${Math.round(maxImageBytes / 1024)} KB)，已跳过图片仅保留文字。`
        );
      } else if (trimmedImg.startsWith('data:image/')) {
        imageDataUrl = trimmedImg;
        preservedImageCount += 1;
      } else {
        warnings.push(`记录 ${baseId} 包含非 data:image/ 格式图片字段，已忽略。`);
      }
    }

    // 5. Timestamps, review stage & history migration
    const createdAt = parseTimestampToIso(raw.created, now);
    const stageRaw =
      typeof raw.done === 'number'
        ? raw.done
        : typeof raw.reviewStage === 'number'
          ? raw.reviewStage
          : 0;
    const reviewStage = Number.isFinite(stageRaw)
      ? Math.max(0, Math.min(4, Math.floor(stageRaw)))
      : 0;

    const rawHistory = Array.isArray(raw.history) ? raw.history : [];
    const itemAttempts: PracticeAttempt[] = [];

    rawHistory.forEach((h, hIdx) => {
      if (!h || typeof h !== 'object') return;
      const levelIdx =
        typeof h.level === 'number' && Number.isFinite(h.level)
          ? Math.max(0, Math.min(3, Math.floor(h.level)))
          : 0;
      const tier = LEVEL_TO_TIER[levelIdx];
      const isCorrect = Boolean(h.ok);
      const attemptTime = parseTimestampToIso(h.t, new Date(createdAt));

      itemAttempts.push({
        id: `att-${baseId}-${hIdx + 1}`,
        user_id: userId,
        problem_id: baseId,
        variant_id: `v2-hist-${baseId}-${tier}-${hIdx + 1}`,
        knowledge_node_id: node.id,
        tier,
        user_answer: typeof h.title === 'string' ? `[2.0记录] ${h.title}` : '[2.0历史记录]',
        is_correct: isCorrect,
        grade_source: 'self_checked_phase1',
        verification_level: 'MOCK_TEMPLATE',
        hint_level_used: 0,
        viewed_full_solution: false,
        elapsed_seconds: 20,
        suspicious_fast: false,
        evidence_weight: isCorrect ? 0.6 : -0.6,
        created_at: attemptTime,
      });
    });

    itemAttempts.sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
    attempts.push(...itemAttempts);

    const latestAttempt = itemAttempts[0] ?? null;
    const baseReviewTime = latestAttempt ? new Date(latestAttempt.created_at) : new Date(createdAt);
    const intervalDays =
      REVIEW_INTERVAL_DAYS[Math.min(reviewStage, REVIEW_INTERVAL_DAYS.length - 1)];
    const nextReviewAt = new Date(
      baseReviewTime.getTime() + intervalDays * 24 * 60 * 60 * 1000
    ).toISOString();

    const highestTier: DifficultyTier =
      itemAttempts.length > 0 ? itemAttempts[0].tier : 'L2';

    const problem: WrongProblem = {
      id: baseId,
      user_id: userId,
      subject,
      chapter_id: node.chapter_id,
      knowledge_node_id: node.id,
      stem,
      ocr_raw: null,
      ocr_status: 'manual_input',
      stem_version: 1,
      my_answer: myAnswer,
      correct_answer: correctAnswer,
      error_reason_category: errorCategory,
      error_reason_detail: errorDetail,
      error_reason_source: 'user_edited',
      difficulty: highestTier,
      image_preview_data_url: imageDataUrl,
      image_path: null,
      image_deleted_at: null,
      review_stage: reviewStage,
      next_review_at: nextReviewAt,
      last_practiced_at: latestAttempt ? latestAttempt.created_at : null,
      last_attempt_correct: latestAttempt ? latestAttempt.is_correct : null,
      is_demo_seed: Boolean(raw.isSample),
      created_at: createdAt,
      updated_at: now.toISOString(),
    };

    problems.push(problem);
  });

  return {
    sourceFormat,
    problems,
    attempts,
    warnings,
    stats: {
      inputCount: rawItems.length,
      migratedCount: problems.length,
      mappedToCoreNodeCount,
      fallbackNodeCount,
      preservedImageCount,
      oversizedImageCount,
      duplicateIdCount,
      migratedAttemptCount: attempts.length,
    },
  };
}

/**
 * Parse raw JSON text in COSMO 2.0 or wrong-problem-v1 format and migrate to 3.0.
 * Throws controlled `V2MigrationError` on malformed JSON or unsupported root shape.
 */
export function migrateV2Json(
  rawJson: string,
  options: MigrateV2Options = {}
): V2MigrationResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    throw new V2MigrationError(
      'INVALID_JSON',
      `JSON 格式损坏，无法解析：${err instanceof Error ? err.message : '未知错误'}`
    );
  }
  return migrateV2Payload(parsed, options);
}

import type { CosmoStoreData, UserProfile, WrongProblem } from '../types/domain';

export const DEMO_USER_ID = '00000000-0000-4000-8000-000000000001';

export function createDefaultProfile(nowIso: string): UserProfile {
  return {
    id: DEMO_USER_ID,
    user_id: DEMO_USER_ID,
    nickname: '演示学习者（本地模式）',
    email: 'demo@cosmo-local.example',
    grade: '高二',
    age_band: '14_to_18',
    guardian_notice_acknowledged: true,
    image_retention_days: 30,
    long_term_memory_enabled: false,
    auth_mode: 'demo_local',
    created_at: nowIso,
    updated_at: nowIso,
  };
}

/**
 * 虚构示例种子错题（2 道），严禁使用真实学生数据；UI 明确标注「示例·可删除」。
 */
export function createSeedProblems(now = new Date()): WrongProblem[] {
  const twoDaysAgo = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000).toISOString();
  const oneDayAgo = new Date(now.getTime() - 1 * 24 * 60 * 60 * 1000).toISOString();
  const twoHoursAgo = new Date(now.getTime() - 2 * 60 * 60 * 1000).toISOString();
  const inTwoDays = new Date(now.getTime() + 2 * 24 * 60 * 60 * 1000).toISOString();

  return [
    {
      id: 'seed-problem-deriv-001',
      user_id: DEMO_USER_ID,
      subject: '高中数学',
      chapter_id: 'ch-deriv',
      knowledge_node_id: 'math-deriv-03',
      stem: '【示例】求函数 f(x) = x² - 2ln(x) 的单调递减区间。',
      ocr_raw: null,
      ocr_status: 'manual_input',
      stem_version: 1,
      my_answer: '求导得 f\'(x) = 2x - 2/x < 0，解得 x ∈ (-∞, -1) ∪ (0, 1)',
      correct_answer: '先定定义域 x > 0，再解 f\'(x) = 2(x² - 1)/x < 0，得单调递减区间为 (0, 1)',
      error_reason_category: '审题漏看定义域或约束',
      error_reason_detail: '未先写出对数真数 x > 0 的定义域约束，导致把 (-∞, -1) 误算入单调区间。',
      error_reason_source: 'user_edited',
      difficulty: 'L2',
      image_preview_data_url: null,
      image_path: null,
      image_deleted_at: null,
      review_stage: 1,
      // 已到期，便于首页「今日待复练」直接验证
      next_review_at: twoHoursAgo,
      last_practiced_at: oneDayAgo,
      last_attempt_correct: false,
      is_demo_seed: true,
      created_at: twoDaysAgo,
      updated_at: oneDayAgo,
    },
    {
      id: 'seed-problem-seq-002',
      user_id: DEMO_USER_ID,
      subject: '高中数学',
      chapter_id: 'ch-seq',
      knowledge_node_id: 'math-seq-03',
      stem: '【示例】已知数列 {aₙ} 的前 n 项和 Sₙ = n² + 2n + 1，求数列 {aₙ} 的通项公式。',
      ocr_raw: null,
      ocr_status: 'manual_input',
      stem_version: 1,
      my_answer: 'aₙ = Sₙ - Sₙ₋₁ = (n² + 2n + 1) - ((n-1)² + 2(n-1) + 1) = 2n + 1',
      correct_answer: '当 n = 1 时，a₁ = S₁ = 4；当 n ≥ 2 时，aₙ = 2n + 1（n=1 代入得 3 ≠ 4），故需分段表示：a₁ = 4，n ≥ 2 时 aₙ = 2n + 1',
      error_reason_category: '公式/定理记错或漏条件',
      error_reason_detail: '使用 aₙ = Sₙ - Sₙ₋₁ 时忘记检验 n = 1 的初始项是否满足通项公式。',
      error_reason_source: 'user_edited',
      difficulty: 'L1',
      image_preview_data_url: null,
      image_path: null,
      image_deleted_at: null,
      review_stage: 0,
      next_review_at: inTwoDays,
      last_practiced_at: null,
      last_attempt_correct: null,
      is_demo_seed: true,
      created_at: oneDayAgo,
      updated_at: oneDayAgo,
    },
  ];
}

export function createInitialStoreData(now = new Date()): CosmoStoreData {
  const nowIso = now.toISOString();
  return {
    schema_version: 'cosmo-3-phase1-v1',
    profile: createDefaultProfile(nowIso),
    wrong_problems: createSeedProblems(now),
    attempts: [],
    disputed_variant_ids: [],
    custom_relations: [],
    problem_knowledge_links: [
      {
        id: 'seed-link-deriv-001-prereq',
        user_id: DEMO_USER_ID,
        problem_id: 'seed-problem-deriv-001',
        knowledge_node_id: 'math-deriv-01',
        link_role: 'prerequisite_gap',
        note: '求导计算与定义域检查需在基本初等函数求导阶段同步养成习惯',
        created_at: nowIso,
      },
      {
        id: 'seed-link-seq-002-secondary',
        user_id: DEMO_USER_ID,
        problem_id: 'seed-problem-seq-002',
        knowledge_node_id: 'math-seq-01',
        link_role: 'secondary',
        note: '可结合等差数列前 n 项和无常数项特征快速判断首项是否分段',
        created_at: nowIso,
      },
    ],
    updated_at: nowIso,
  };
}

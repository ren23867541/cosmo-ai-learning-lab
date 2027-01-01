-- =============================================================================
-- COSMO 3.0 Phase 1 - Initial PostgreSQL Schema, RLS Policies & Storage Notes
-- Aligns with: COSMO-3.0-方案修订版.md (Chapters 1, 2, 4, 6, 7)
-- Target: Supabase PostgreSQL 15+
-- =============================================================================

-- Enable UUID generation
create extension if not exists "pgcrypto";

-- -----------------------------------------------------------------------------
-- 1. ENUM TYPES
-- -----------------------------------------------------------------------------
do $$ begin
  create type public.ocr_status_enum as enum (
    'ocr_pending',
    'user_confirmed',
    'manual_input',
    'ocr_failed'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.difficulty_tier_enum as enum ('L1', 'L2', 'L3', 'L4');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.verification_level_enum as enum (
    'A_SYMBOLIC',
    'B_RULE',
    'C_HUMAN_REVIEW',
    'MOCK_TEMPLATE'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.verification_status_enum as enum (
    'passed',
    'failed',
    'timeout',
    'uncertain',
    'format_only',
    'unverified_mock'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.mastery_status_enum as enum (
    'unassessed',
    'learning',
    'consolidating',
    'mastered'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.reliability_level_enum as enum (
    'insufficient',
    'low',
    'medium',
    'high'
  );
exception when duplicate_object then null; end $$;

-- -----------------------------------------------------------------------------
-- 2. TABLES
-- -----------------------------------------------------------------------------

-- 2.1 profiles (minimized PII: no real name, phone, school, class, ID number)
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  user_id uuid not null unique references auth.users (id) on delete cascade,
  nickname text not null default 'COSMO 学习者',
  grade text check (grade in ('高一', '高二', '高三', '其他')) default '高二',
  age_band text check (age_band in ('under_14', '14_to_18', 'adult')) default '14_to_18',
  guardian_notice_acknowledged boolean not null default false,
  image_retention_days integer not null default 30 check (image_retention_days in (1, 7, 30, 90)),
  long_term_memory_enabled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2.2 knowledge_nodes (shared taxonomy: 16 core high-school math nodes + 1 fallback)
create table if not exists public.knowledge_nodes (
  id text primary key,
  subject text not null default '高中数学',
  chapter_id text not null,
  chapter_name text not null,
  name text not null,
  description text not null default '',
  primary_verification_level public.verification_level_enum not null default 'A_SYMBOLIC',
  is_fallback boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

-- 2.3 wrong_problems (core user wrong-problem archive)
create table if not exists public.wrong_problems (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  subject text not null default '高中数学',
  chapter_id text not null,
  knowledge_node_id text not null references public.knowledge_nodes (id),
  stem text not null,
  ocr_raw text,
  ocr_status public.ocr_status_enum not null default 'manual_input',
  stem_version integer not null default 1,
  my_answer text not null default '',
  correct_answer text not null default '',
  error_reason_category text not null default '概念理解偏差',
  error_reason_detail text not null default '',
  error_reason_source text not null default 'user_edited' check (error_reason_source in ('user_edited', 'ai_inferred')),
  difficulty public.difficulty_tier_enum not null default 'L2',
  image_path text,
  image_deleted_at timestamptz,
  review_stage integer not null default 0 check (review_stage between 0 and 4),
  next_review_at timestamptz,
  last_practiced_at timestamptz,
  last_attempt_correct boolean,
  is_demo_seed boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_wrong_problems_user_id on public.wrong_problems (user_id);
create index if not exists idx_wrong_problems_node on public.wrong_problems (user_id, knowledge_node_id);
create index if not exists idx_wrong_problems_review on public.wrong_problems (user_id, next_review_at);

-- 2.4 variants (L1-L4 variants tied to wrong_problems; Phase 1 stores local mock templates only)
create table if not exists public.variants (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  problem_id uuid not null references public.wrong_problems (id) on delete cascade,
  knowledge_node_id text not null references public.knowledge_nodes (id),
  tier public.difficulty_tier_enum not null,
  stem text not null,
  hint_step_1 text not null default '',
  hint_step_2 text not null default '',
  solution_steps text not null default '',
  reference_answer text not null default '',
  verification_level public.verification_level_enum not null default 'MOCK_TEMPLATE',
  verification_status public.verification_status_enum not null default 'unverified_mock',
  is_mock_template boolean not null default true,
  user_dispute_flag boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_variants_user_problem on public.variants (user_id, problem_id);

-- 2.5 attempts (practice attempt logs with anti-gaming & evidence metadata)
create table if not exists public.attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  problem_id uuid not null references public.wrong_problems (id) on delete cascade,
  variant_id text not null,
  knowledge_node_id text not null references public.knowledge_nodes (id),
  tier public.difficulty_tier_enum not null,
  user_answer text not null default '',
  is_correct boolean not null,
  grade_source text not null default 'self_checked_phase1' check (
    grade_source in ('sympy_a', 'rule_b', 'self_checked_fallback', 'self_checked_phase1')
  ),
  verification_level public.verification_level_enum not null default 'MOCK_TEMPLATE',
  hint_level_used smallint not null default 0 check (hint_level_used between 0 and 2),
  viewed_full_solution boolean not null default false,
  elapsed_seconds integer not null default 0 check (elapsed_seconds >= 0),
  suspicious_fast boolean not null default false,
  evidence_weight numeric(6, 3) not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists idx_attempts_user_node on public.attempts (user_id, knowledge_node_id, created_at desc);
create index if not exists idx_attempts_user_problem on public.attempts (user_id, problem_id, created_at desc);

-- 2.6 user_knowledge_states (materialized mastery state per user + knowledge_node)
create table if not exists public.user_knowledge_states (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  knowledge_node_id text not null references public.knowledge_nodes (id),
  status public.mastery_status_enum not null default 'unassessed',
  reliability public.reliability_level_enum not null default 'insufficient',
  point_estimate numeric(5, 4) not null default 0.5000,
  lower_bound numeric(5, 4) not null default 0.1500,
  effective_sample_count integer not null default 0,
  effective_weight_sum numeric(8, 3) not null default 0,
  distinct_success_days integer not null default 0,
  ab_verified_l2_plus_count integer not null default 0,
  capped_by_self_assessment boolean not null default false,
  updated_at timestamptz not null default now(),
  unique (user_id, knowledge_node_id)
);

create index if not exists idx_uks_user on public.user_knowledge_states (user_id);

-- -----------------------------------------------------------------------------
-- 3. UPDATED_AT TRIGGER
-- -----------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

drop trigger if exists trg_wrong_problems_updated_at on public.wrong_problems;
create trigger trg_wrong_problems_updated_at
  before update on public.wrong_problems
  for each row execute function public.set_updated_at();

drop trigger if exists trg_uks_updated_at on public.user_knowledge_states;
create trigger trg_uks_updated_at
  before update on public.user_knowledge_states
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 4. ROW LEVEL SECURITY (RLS) - STRICT auth.uid() = user_id ISOLATION
-- -----------------------------------------------------------------------------

-- profiles
alter table public.profiles enable row level security;
alter table public.profiles force row level security;

drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles
  for select using (auth.uid() = user_id);

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own" on public.profiles
  for insert with check (auth.uid() = user_id and auth.uid() = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "profiles_delete_own" on public.profiles;
create policy "profiles_delete_own" on public.profiles
  for delete using (auth.uid() = user_id);

-- knowledge_nodes (read-only taxonomy for authenticated/anon clients; writes restricted to service_role)
alter table public.knowledge_nodes enable row level security;
alter table public.knowledge_nodes force row level security;

drop policy if exists "knowledge_nodes_read_all" on public.knowledge_nodes;
create policy "knowledge_nodes_read_all" on public.knowledge_nodes
  for select using (true);

-- wrong_problems
alter table public.wrong_problems enable row level security;
alter table public.wrong_problems force row level security;

drop policy if exists "wrong_problems_select_own" on public.wrong_problems;
create policy "wrong_problems_select_own" on public.wrong_problems
  for select using (auth.uid() = user_id);

drop policy if exists "wrong_problems_insert_own" on public.wrong_problems;
create policy "wrong_problems_insert_own" on public.wrong_problems
  for insert with check (auth.uid() = user_id);

drop policy if exists "wrong_problems_update_own" on public.wrong_problems;
create policy "wrong_problems_update_own" on public.wrong_problems
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "wrong_problems_delete_own" on public.wrong_problems;
create policy "wrong_problems_delete_own" on public.wrong_problems
  for delete using (auth.uid() = user_id);

-- variants
alter table public.variants enable row level security;
alter table public.variants force row level security;

drop policy if exists "variants_select_own" on public.variants;
create policy "variants_select_own" on public.variants
  for select using (auth.uid() = user_id);

drop policy if exists "variants_insert_own" on public.variants;
create policy "variants_insert_own" on public.variants
  for insert with check (auth.uid() = user_id);

drop policy if exists "variants_update_own" on public.variants;
create policy "variants_update_own" on public.variants
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "variants_delete_own" on public.variants;
create policy "variants_delete_own" on public.variants
  for delete using (auth.uid() = user_id);

-- attempts
alter table public.attempts enable row level security;
alter table public.attempts force row level security;

drop policy if exists "attempts_select_own" on public.attempts;
create policy "attempts_select_own" on public.attempts
  for select using (auth.uid() = user_id);

drop policy if exists "attempts_insert_own" on public.attempts;
create policy "attempts_insert_own" on public.attempts
  for insert with check (auth.uid() = user_id);

drop policy if exists "attempts_update_own" on public.attempts;
create policy "attempts_update_own" on public.attempts
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "attempts_delete_own" on public.attempts;
create policy "attempts_delete_own" on public.attempts
  for delete using (auth.uid() = user_id);

-- user_knowledge_states
alter table public.user_knowledge_states enable row level security;
alter table public.user_knowledge_states force row level security;

drop policy if exists "uks_select_own" on public.user_knowledge_states;
create policy "uks_select_own" on public.user_knowledge_states
  for select using (auth.uid() = user_id);

drop policy if exists "uks_insert_own" on public.user_knowledge_states;
create policy "uks_insert_own" on public.user_knowledge_states
  for insert with check (auth.uid() = user_id);

drop policy if exists "uks_update_own" on public.user_knowledge_states;
create policy "uks_update_own" on public.user_knowledge_states
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "uks_delete_own" on public.user_knowledge_states;
create policy "uks_delete_own" on public.user_knowledge_states
  for delete using (auth.uid() = user_id);

-- -----------------------------------------------------------------------------
-- 5. SEED TAXONOMY: 16 CORE HIGH-SCHOOL MATH NODES + 1 FALLBACK NODE (Ch. 1.3)
-- -----------------------------------------------------------------------------
insert into public.knowledge_nodes (id, subject, chapter_id, chapter_name, name, description, primary_verification_level, is_fallback, sort_order)
values
  -- Chapter 1: 一元函数导数及其应用 (4)
  ('math-deriv-01', '高中数学', 'ch-deriv', '一、一元函数导数及其应用', '基本初等函数与复合函数求导', '幂/指/对/三角求导法则与链式法则计算', 'A_SYMBOLIC', false, 1),
  ('math-deriv-02', '高中数学', 'ch-deriv', '一、一元函数导数及其应用', '曲线在某点/过某点的切线方程', '区分“在某点”与“过某点”的切线斜率与方程求解', 'A_SYMBOLIC', false, 2),
  ('math-deriv-03', '高中数学', 'ch-deriv', '一、一元函数导数及其应用', '利用导数求函数单调区间', '先定定义域再判断导函数正负区间', 'A_SYMBOLIC', false, 3),
  ('math-deriv-04', '高中数学', 'ch-deriv', '一、一元函数导数及其应用', '函数的极值与闭区间最值（无参/定参）', '驻点检验、极值判定与端点值比较', 'A_SYMBOLIC', false, 4),

  -- Chapter 2: 三角函数与解三角形 (4)
  ('math-trig-01', '高中数学', 'ch-trig', '二、三角函数与解三角形', '同角三角函数基本关系与诱导公式求值', 'sin²+cos²=1、tan=sin/cos 与象限符号判定', 'A_SYMBOLIC', false, 5),
  ('math-trig-02', '高中数学', 'ch-trig', '二、三角函数与解三角形', '三角恒等变换（和差倍角化简求值）', '两角和差、二倍角、辅助角公式化简求值', 'A_SYMBOLIC', false, 6),
  ('math-trig-03', '高中数学', 'ch-trig', '二、三角函数与解三角形', '正弦定理/余弦定理解三角形（边角求值、面积）', '边角互化、面积公式与三角形存在性检验', 'B_RULE', false, 7),
  ('math-trig-04', '高中数学', 'ch-trig', '二、三角函数与解三角形', '三角函数图像性质（周期、最值、单调区间）', 'Asin(ωx+φ)+b 的周期、对称轴、单调区间与值域', 'B_RULE', false, 8),

  -- Chapter 3: 数列 (4)
  ('math-seq-01', '高中数学', 'ch-seq', '三、数列', '等差数列通项与前 n 项和计算', '首项公差求解、通项公式与前 n 项和最值', 'A_SYMBOLIC', false, 9),
  ('math-seq-02', '高中数学', 'ch-seq', '三、数列', '等比数列通项与前 n 项和计算', '公比 q=1 与 q≠1 分类讨论、通项与求和', 'A_SYMBOLIC', false, 10),
  ('math-seq-03', '高中数学', 'ch-seq', '三、数列', '已知 Sn 求 an（含 n=1 分段校验）', 'an = Sn - S(n-1) (n>=2) 且必须单独检验 n=1', 'A_SYMBOLIC', false, 11),
  ('math-seq-04', '高中数学', 'ch-seq', '三、数列', '裂项相消与错位相减基础求和', '分式裂项消元、等差乘等比错位相减求和', 'A_SYMBOLIC', false, 12),

  -- Chapter 4: 直线、圆与圆锥曲线（计算子集） (4)
  ('math-conic-01', '高中数学', 'ch-conic', '四、直线、圆与圆锥曲线（计算子集）', '直线方程与点到直线距离、直线与圆位置关系', '斜率存在性讨论、点线距离与圆的弦长/切线', 'A_SYMBOLIC', false, 13),
  ('math-conic-02', '高中数学', 'ch-conic', '四、直线、圆与圆锥曲线（计算子集）', '椭圆/双曲线/抛物线标准方程与几何性质', '焦点、准线、离心率 e、渐近线与 a/b/c 关系', 'A_SYMBOLIC', false, 14),
  ('math-conic-03', '高中数学', 'ch-conic', '四、直线、圆与圆锥曲线（计算子集）', '直线与圆锥曲线联立、判别式 Δ>0 检验与韦达定理', '联立消元、二次项系数非零与 Δ>0 约束检验', 'B_RULE', false, 15),
  ('math-conic-04', '高中数学', 'ch-conic', '四、直线、圆与圆锥曲线（计算子集）', '圆锥曲线弦长公式与中点弦计算', '弦长公式、点差法与中点在曲线内部校验', 'B_RULE', false, 16),

  -- Fallback node
  ('math-other-00', '高中数学', 'ch-other', '五、其他数学考点（兜底）', '其他数学考点', '立体几何证明、概率统计建模、压轴证明或暂未归类的高中数学题（C 级人工复核模式）', 'C_HUMAN_REVIEW', true, 99)
on conflict (id) do update set
  chapter_id = excluded.chapter_id,
  chapter_name = excluded.chapter_name,
  name = excluded.name,
  description = excluded.description,
  primary_verification_level = excluded.primary_verification_level,
  is_fallback = excluded.is_fallback,
  sort_order = excluded.sort_order;

-- -----------------------------------------------------------------------------
-- 6. PRIVATE STORAGE BUCKET & RLS POLICY SPECIFICATION (problem-images)
-- -----------------------------------------------------------------------------
-- Security requirements (COSMO 3.0 Ch. 6.3 & 6.6):
-- 1. Bucket `problem-images` MUST be PRIVATE (`public = false`).
-- 2. Object key path MUST follow `{auth.uid()}/{problem_id}/{filename}` prefix isolation.
-- 3. Frontend MUST NEVER receive public permanent URLs; access ONLY via short-lived
--    Signed URLs (TTL <= 15 minutes / 900 seconds) generated for the owner.
-- 4. Default retention: 30 days after `ocr_status = 'user_confirmed'` (configurable 1/7/30/90 days);
--    scheduled backend cleanup job hard-deletes expired objects and sets `image_deleted_at`.
-- 5. On single-problem delete or "delete image only", immediately delete Storage object.
--
-- Apply in Supabase SQL Editor when provisioning a real Supabase project:
--
-- insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
-- values (
--   'problem-images',
--   'problem-images',
--   false,
--   5242880, -- 5 MB max per image
--   array['image/jpeg', 'image/png', 'image/webp']
-- )
-- on conflict (id) do nothing;
--
-- create policy "storage_problem_images_select_own"
--   on storage.objects for select
--   using (
--     bucket_id = 'problem-images'
--     and auth.uid()::text = (storage.foldername(name))[1]
--   );
--
-- create policy "storage_problem_images_insert_own"
--   on storage.objects for insert
--   with check (
--     bucket_id = 'problem-images'
--     and auth.uid()::text = (storage.foldername(name))[1]
--   );
--
-- create policy "storage_problem_images_delete_own"
--   on storage.objects for delete
--   using (
--     bucket_id = 'problem-images'
--     and auth.uid()::text = (storage.foldername(name))[1]
--   );

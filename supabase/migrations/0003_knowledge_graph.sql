-- =============================================================================
-- COSMO 3.0 Knowledge Graph - Cloud-Ready Incremental PostgreSQL Schema & RLS
-- Depends on: 0001_init.sql + 0002_grants.sql
-- Target: Supabase PostgreSQL 15+ (idempotent, FORCE RLS, explicit GRANTs)
-- Tables added:
--   1. public.knowledge_relations (canonical system edges + user custom edges)
--   2. public.problem_knowledge_links (multi-node wrong problem linking)
-- View added:
--   3. public.knowledge_graph_node_summary (security_invoker = true)
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. ENUM TYPES
-- -----------------------------------------------------------------------------
do $$ begin
  create type public.knowledge_relation_type_enum as enum (
    'prerequisite',
    'related',
    'confusable'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.problem_link_role_enum as enum (
    'primary',
    'secondary',
    'prerequisite_gap'
  );
exception when duplicate_object then null; end $$;

-- -----------------------------------------------------------------------------
-- 2. TABLES
-- -----------------------------------------------------------------------------

-- 2.1 knowledge_relations
-- Canonical system relations have (is_system = true, user_id IS NULL) and are
-- read-only for clients. User custom relations have (is_system = false, user_id = auth.uid()).
create table if not exists public.knowledge_relations (
  id text primary key,
  user_id uuid references auth.users (id) on delete cascade,
  source_node_id text not null references public.knowledge_nodes (id) on delete cascade,
  target_node_id text not null references public.knowledge_nodes (id) on delete cascade,
  relation_type public.knowledge_relation_type_enum not null,
  weight numeric(4, 3) not null default 0.800 check (weight > 0 and weight <= 1),
  rationale text not null default '',
  is_system boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chk_kr_no_self_loop check (source_node_id <> target_node_id),
  constraint chk_kr_system_owner check (
    (is_system = true and user_id is null)
    or (is_system = false and user_id is not null)
  )
);

create unique index if not exists uq_kr_system_edge
  on public.knowledge_relations (source_node_id, target_node_id, relation_type)
  where is_system = true;

create unique index if not exists uq_kr_user_edge
  on public.knowledge_relations (user_id, source_node_id, target_node_id, relation_type)
  where is_system = false;

create index if not exists idx_kr_source on public.knowledge_relations (source_node_id);
create index if not exists idx_kr_target on public.knowledge_relations (target_node_id);
create index if not exists idx_kr_user on public.knowledge_relations (user_id) where user_id is not null;

-- 2.2 problem_knowledge_links
-- Enables linking a wrong problem to multiple knowledge nodes (primary, secondary,
-- prerequisite_gap) while preserving wrong_problems.knowledge_node_id as the primary anchor.
create table if not exists public.problem_knowledge_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  problem_id uuid not null references public.wrong_problems (id) on delete cascade,
  knowledge_node_id text not null references public.knowledge_nodes (id) on delete cascade,
  link_role public.problem_link_role_enum not null default 'secondary',
  note text not null default '',
  created_at timestamptz not null default now(),
  unique (user_id, problem_id, knowledge_node_id)
);

create index if not exists idx_pkl_user_node
  on public.problem_knowledge_links (user_id, knowledge_node_id);
create index if not exists idx_pkl_user_problem
  on public.problem_knowledge_links (user_id, problem_id);

-- -----------------------------------------------------------------------------
-- 3. UPDATED_AT TRIGGER
-- -----------------------------------------------------------------------------
drop trigger if exists trg_knowledge_relations_updated_at on public.knowledge_relations;
create trigger trg_knowledge_relations_updated_at
  before update on public.knowledge_relations
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 4. ROW LEVEL SECURITY (ENABLE + FORCE RLS)
-- -----------------------------------------------------------------------------

-- 4.1 knowledge_relations
alter table public.knowledge_relations enable row level security;
alter table public.knowledge_relations force row level security;

drop policy if exists "kr_select_system_or_own" on public.knowledge_relations;
create policy "kr_select_system_or_own" on public.knowledge_relations
  for select using (is_system = true or auth.uid() = user_id);

drop policy if exists "kr_insert_own" on public.knowledge_relations;
create policy "kr_insert_own" on public.knowledge_relations
  for insert with check (is_system = false and auth.uid() = user_id);

drop policy if exists "kr_update_own" on public.knowledge_relations;
create policy "kr_update_own" on public.knowledge_relations
  for update
  using (is_system = false and auth.uid() = user_id)
  with check (is_system = false and auth.uid() = user_id);

drop policy if exists "kr_delete_own" on public.knowledge_relations;
create policy "kr_delete_own" on public.knowledge_relations
  for delete using (is_system = false and auth.uid() = user_id);

-- 4.2 problem_knowledge_links (strict owner + problem ownership verification)
alter table public.problem_knowledge_links enable row level security;
alter table public.problem_knowledge_links force row level security;

drop policy if exists "pkl_select_own" on public.problem_knowledge_links;
create policy "pkl_select_own" on public.problem_knowledge_links
  for select using (auth.uid() = user_id);

drop policy if exists "pkl_insert_own" on public.problem_knowledge_links;
create policy "pkl_insert_own" on public.problem_knowledge_links
  for insert with check (
    auth.uid() = user_id
    and exists (
      select 1
      from public.wrong_problems wp
      where wp.id = problem_id
        and wp.user_id = auth.uid()
    )
  );

drop policy if exists "pkl_update_own" on public.problem_knowledge_links;
create policy "pkl_update_own" on public.problem_knowledge_links
  for update
  using (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    and exists (
      select 1
      from public.wrong_problems wp
      where wp.id = problem_id
        and wp.user_id = auth.uid()
    )
  );

drop policy if exists "pkl_delete_own" on public.problem_knowledge_links;
create policy "pkl_delete_own" on public.problem_knowledge_links
  for delete using (auth.uid() = user_id);

-- -----------------------------------------------------------------------------
-- 5. SECURITY-INVOKER GRAPH SUMMARY VIEW (RESPECTS UNDERLYING TABLE RLS)
-- -----------------------------------------------------------------------------
create or replace view public.knowledge_graph_node_summary
with (security_invoker = true) as
select
  kn.id as knowledge_node_id,
  kn.subject,
  kn.chapter_id,
  kn.chapter_name,
  kn.name,
  kn.primary_verification_level,
  kn.is_fallback,
  kn.sort_order,
  coalesce(uks.status, 'unassessed'::public.mastery_status_enum) as mastery_status,
  coalesce(uks.reliability, 'insufficient'::public.reliability_level_enum) as reliability,
  coalesce(uks.point_estimate, 0.5000) as point_estimate,
  coalesce(uks.lower_bound, 0.1500) as lower_bound,
  coalesce(uks.effective_sample_count, 0) as effective_sample_count,
  coalesce(uks.distinct_success_days, 0) as distinct_success_days,
  coalesce(wp_agg.primary_problem_count, 0)::integer as primary_problem_count,
  coalesce(pkl_agg.extra_link_count, 0)::integer as extra_link_count,
  coalesce(wp_agg.due_problem_count, 0)::integer as due_problem_count
from public.knowledge_nodes kn
left join public.user_knowledge_states uks
  on uks.knowledge_node_id = kn.id
  and uks.user_id = auth.uid()
left join (
  select
    knowledge_node_id,
    count(*)::integer as primary_problem_count,
    count(*) filter (where next_review_at is null or next_review_at <= now())::integer as due_problem_count
  from public.wrong_problems
  where user_id = auth.uid()
  group by knowledge_node_id
) wp_agg on wp_agg.knowledge_node_id = kn.id
left join (
  select
    knowledge_node_id,
    count(*)::integer as extra_link_count
  from public.problem_knowledge_links
  where user_id = auth.uid()
    and link_role <> 'primary'
  group by knowledge_node_id
) pkl_agg on pkl_agg.knowledge_node_id = kn.id
order by kn.sort_order asc;

-- -----------------------------------------------------------------------------
-- 6. SEED 24 CANONICAL HIGH-SCHOOL MATH KNOWLEDGE GRAPH RELATIONS
-- Mirrors src/data/knowledgeGraph.ts 1:1
-- -----------------------------------------------------------------------------
insert into public.knowledge_relations (
  id, user_id, source_node_id, target_node_id, relation_type, weight, rationale, is_system
)
values
  -- Chapter 1: 导数及其应用
  ('rel-sys-deriv-01-02', null, 'math-deriv-01', 'math-deriv-02', 'prerequisite', 0.950, '求切线斜率必须先准确完成基本初等与复合函数求导', true),
  ('rel-sys-deriv-01-03', null, 'math-deriv-01', 'math-deriv-03', 'prerequisite', 0.980, '判断单调区间依赖准确求导与导数零点因式分解', true),
  ('rel-sys-deriv-03-04', null, 'math-deriv-03', 'math-deriv-04', 'prerequisite', 0.960, '极值与闭区间最值直接建立在单调区间划分与驻点符号变化之上', true),
  ('rel-sys-deriv-02-04', null, 'math-deriv-02', 'math-deriv-04', 'related', 0.720, '切线放缩与极值最值常在同一导数解答题中前后衔接', true),

  -- Chapter 2: 三角函数与解三角形
  ('rel-sys-trig-01-02', null, 'math-trig-01', 'math-trig-02', 'prerequisite', 0.950, '同角关系与诱导公式是和差倍角与辅助角恒等变换的基础', true),
  ('rel-sys-trig-02-03', null, 'math-trig-02', 'math-trig-03', 'prerequisite', 0.900, '解三角形中常需先做二倍角、和差化简再套用正余弦定理', true),
  ('rel-sys-trig-02-04', null, 'math-trig-02', 'math-trig-04', 'prerequisite', 0.920, '三角图像性质通常需先通过辅助角公式化为 Asin(ωx+φ)+b 形式', true),
  ('rel-sys-trig-01-03', null, 'math-trig-01', 'math-trig-03', 'related', 0.780, '解三角形已知 cosA 求 sinA 及面积时频繁使用 sin²A+cos²A=1', true),
  ('rel-sys-trig-03-04', null, 'math-trig-03', 'math-trig-04', 'related', 0.760, '锐角/限定角三角形周长与面积最值常转化为三角函数值域问题', true),

  -- Chapter 3: 数列
  ('rel-sys-seq-01-02', null, 'math-seq-01', 'math-seq-02', 'confusable', 0.850, '等差与等比求和公式、下标性质易混，且等比需额外分类讨论 q=1', true),
  ('rel-sys-seq-01-03', null, 'math-seq-01', 'math-seq-03', 'prerequisite', 0.880, '由二次型 Sn 反求 an 时需对比等差数列前 n 项和特征并检验 n=1', true),
  ('rel-sys-seq-02-03', null, 'math-seq-02', 'math-seq-03', 'prerequisite', 0.860, '由指数型 Sn 求 an 需构造等比递推并检验首项是否合并', true),
  ('rel-sys-seq-01-04', null, 'math-seq-01', 'math-seq-04', 'prerequisite', 0.900, '分式裂项相消与错位相减均依赖等差通项结构拆分', true),
  ('rel-sys-seq-02-04', null, 'math-seq-02', 'math-seq-04', 'prerequisite', 0.940, '错位相减法最后一步直接调用等比数列前 n 项和公式', true),
  ('rel-sys-seq-03-04', null, 'math-seq-03', 'math-seq-04', 'related', 0.820, '高考数列综合题常先由 Sn 求通项，再衔接裂项或错位相减求和', true),

  -- Chapter 4: 直线、圆与圆锥曲线
  ('rel-sys-conic-01-02', null, 'math-conic-01', 'math-conic-02', 'prerequisite', 0.840, '圆锥曲线焦半径、渐近线与距离计算以直线方程和点线距离为工具', true),
  ('rel-sys-conic-01-03', null, 'math-conic-01', 'math-conic-03', 'prerequisite', 0.920, '联立方程前必须正确设出直线方程并讨论斜率是否存在', true),
  ('rel-sys-conic-02-03', null, 'math-conic-02', 'math-conic-03', 'prerequisite', 0.940, '联立消元需先准确确定椭圆/双曲线/抛物线的标准方程与参数约束', true),
  ('rel-sys-conic-03-04', null, 'math-conic-03', 'math-conic-04', 'prerequisite', 0.960, '弦长公式与中点弦计算直接以联立后的韦达定理及 Δ>0 检验为前提', true),
  ('rel-sys-conic-01-04', null, 'math-conic-01', 'math-conic-04', 'confusable', 0.780, '圆的垂径定理弦长法与圆锥曲线韦达弦长公式易混用', true),

  -- Cross-chapter bridges
  ('rel-sys-cross-deriv-trig', null, 'math-deriv-03', 'math-trig-04', 'confusable', 0.740, '求单调区间时，导数法需先看定义域，三角图像法则需整体代换并注意周期', true),
  ('rel-sys-cross-deriv-conic', null, 'math-deriv-02', 'math-conic-01', 'related', 0.760, '曲线切线斜率与直线斜率、点斜式及直线与圆相切条件高度呼应', true),
  ('rel-sys-cross-deriv-seq', null, 'math-deriv-04', 'math-seq-04', 'related', 0.680, '函数最值放缩常用于证明数列求和不等式上界', true),
  ('rel-sys-cross-other-deriv', null, 'math-deriv-04', 'math-other-00', 'related', 0.550, '含参压轴综合证明题可暂归入兜底节点（C 级人工复核）并关联核心导数考点', true)
on conflict (id) do update set
  source_node_id = excluded.source_node_id,
  target_node_id = excluded.target_node_id,
  relation_type = excluded.relation_type,
  weight = excluded.weight,
  rationale = excluded.rationale,
  is_system = excluded.is_system;

-- -----------------------------------------------------------------------------
-- 7. EXPLICIT TABLE-LEVEL GRANTS & HARDENING (G1 Cloud Verification Lesson)
-- -----------------------------------------------------------------------------
grant usage on schema public to anon, authenticated;

grant select on public.knowledge_relations to anon, authenticated;
grant insert, update, delete on public.knowledge_relations to authenticated;

grant select, insert, update, delete on public.problem_knowledge_links to authenticated;
revoke all on public.problem_knowledge_links from anon;

grant select on public.knowledge_graph_node_summary to authenticated;
revoke all on public.knowledge_graph_node_summary from anon;

revoke truncate, references, trigger on public.knowledge_relations, public.problem_knowledge_links from anon, authenticated;

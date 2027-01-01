-- =============================================================================
-- COSMO 3.0 Phase 2A (PROPOSED) - 0003_phase2a.proposed.sql
-- Proposal draft placed under phase2a-evidence/ ONLY.
-- NOTE:
--   1. Do NOT modify supabase/migrations/ here (0001_init.sql & 0002_grants.sql
--      are already solidified; migration promotion is owned by parallel track).
--   2. SQL only — NOT executed against any cloud Supabase environment here.
--   3. Incorporates G1 cloud verification lesson: explicit table-level GRANTs
--      for `authenticated` and REVOKE of truncate/references/trigger so
--      PostgREST evaluates RLS cleanly instead of returning 403 (42501).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. public.variant_verifications (Aligned with COSMO 3.0 Spec Section 2.3)
-- -----------------------------------------------------------------------------
-- Ownership model choice (二选一明确):
--   Adopted direct `user_id` column referencing `auth.users(id)` rather than
--   indirect join via `variants.user_id`, because:
--   (a) Failed verification retries before variant admission have `variant_id IS NULL`;
--   (b) Direct `auth.uid() = user_id` RLS evaluation avoids extra subqueries and
--       prevents orphaned audit rows from losing tenant isolation.
create table if not exists public.variant_verifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  variant_id uuid references public.variants (id) on delete set null,
  generation_job_id uuid not null,
  knowledge_node_id text not null references public.knowledge_nodes (id),
  verification_level public.verification_level_enum not null,
  status public.verification_status_enum not null,
  engine_name text not null,
  engine_version text not null,
  spec_payload jsonb,
  engine_output jsonb,
  checks_detail jsonb not null default '{}'::jsonb,
  retry_index smallint not null default 0 check (retry_index between 0 and 2),
  latency_ms integer not null default 0 check (latency_ms >= 0),
  error_code text,
  error_message text,
  user_dispute_flag boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_vv_user_job
  on public.variant_verifications (user_id, generation_job_id, retry_index);
create index if not exists idx_vv_variant
  on public.variant_verifications (variant_id);
create index if not exists idx_vv_node_status
  on public.variant_verifications (knowledge_node_id, verification_level, status, created_at desc);

-- -----------------------------------------------------------------------------
-- 2. public.ai_usage_ledger (Quota, Budget Circuit Breaker & Idempotency Ledger)
-- -----------------------------------------------------------------------------
create table if not exists public.ai_usage_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  task text not null check (
    task in ('ocr', 'diagnose', 'generate_variant', 'verify', 'grade')
  ),
  provider text not null,
  units integer not null default 0 check (units >= 0),
  estimated_cost_cny numeric(10, 6) not null default 0 check (estimated_cost_cny >= 0),
  idempotency_key text not null,
  model_name text not null default 'local_deterministic',
  fallback_level text not null default 'L2' -- Closure: unified levels, L2=cache/local/manual, L3=quota/budget only check (fallback_level in ('L0', 'L1', 'L2', 'L3')),
  status text not null default 'succeeded' check (
    status in ('pending', 'succeeded', 'failed', 'degraded', 'blocked_quota', 'blocked_budget')
  ),
  latency_ms integer not null default 0 check (latency_ms >= 0),
  error_code text,
  usage_date date not null default current_date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, idempotency_key)
);

create index if not exists idx_ai_usage_ledger_user_task_date
  on public.ai_usage_ledger (user_id, task, usage_date, created_at desc);
create index if not exists idx_ai_usage_ledger_date_status
  on public.ai_usage_ledger (usage_date, status);

drop trigger if exists trg_ai_usage_ledger_updated_at on public.ai_usage_ledger;
create trigger trg_ai_usage_ledger_updated_at
  before update on public.ai_usage_ledger
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 3. ROW LEVEL SECURITY (ENABLE + FORCE RLS, STRICT auth.uid() = user_id)
-- -----------------------------------------------------------------------------
-- Note: In production once the server-side AI/SymPy gateway handles all writes
-- via `service_role`, INSERT/UPDATE/DELETE policies for `authenticated` may be
-- further tightened to SELECT-only to prevent client-side tampering.

-- 3.1 variant_verifications RLS
alter table public.variant_verifications enable row level security;
alter table public.variant_verifications force row level security;

drop policy if exists "variant_verifications_select_own" on public.variant_verifications;
create policy "variant_verifications_select_own" on public.variant_verifications
  for select using (auth.uid() = user_id);

drop policy if exists "variant_verifications_insert_own" on public.variant_verifications;
create policy "variant_verifications_insert_own" on public.variant_verifications
  for insert with check (auth.uid() = user_id);

drop policy if exists "variant_verifications_update_own" on public.variant_verifications;
create policy "variant_verifications_update_own" on public.variant_verifications
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "variant_verifications_delete_own" on public.variant_verifications;
create policy "variant_verifications_delete_own" on public.variant_verifications
  for delete using (auth.uid() = user_id);

-- 3.2 ai_usage_ledger RLS
alter table public.ai_usage_ledger enable row level security;
alter table public.ai_usage_ledger force row level security;

drop policy if exists "ai_usage_ledger_select_own" on public.ai_usage_ledger;
create policy "ai_usage_ledger_select_own" on public.ai_usage_ledger
  for select using (auth.uid() = user_id);

drop policy if exists "ai_usage_ledger_insert_own" on public.ai_usage_ledger;
create policy "ai_usage_ledger_insert_own" on public.ai_usage_ledger
  for insert with check (auth.uid() = user_id);

drop policy if exists "ai_usage_ledger_update_own" on public.ai_usage_ledger;
create policy "ai_usage_ledger_update_own" on public.ai_usage_ledger
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "ai_usage_ledger_delete_own" on public.ai_usage_ledger;
create policy "ai_usage_ledger_delete_own" on public.ai_usage_ledger
  for delete using (auth.uid() = user_id);

-- -----------------------------------------------------------------------------
-- 4. TABLE-LEVEL GRANTS & DANGEROUS PRIVILEGE REVOCATION (G1 Cloud Lesson)
-- -----------------------------------------------------------------------------
-- Without explicit GRANTs on newly created tables, PostgREST rejects authenticated
-- requests with HTTP 403 (42501) before RLS policies are even evaluated.
grant usage on schema public to anon, authenticated;

grant select, insert, update, delete on public.variant_verifications to authenticated;
grant select, insert, update, delete on public.ai_usage_ledger to authenticated;

revoke all on public.variant_verifications from anon;
revoke all on public.ai_usage_ledger from anon;

revoke truncate, references, trigger on public.variant_verifications from anon, authenticated;
revoke truncate, references, trigger on public.ai_usage_ledger from anon, authenticated;

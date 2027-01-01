-- COSMO 3.0 migration 0002: table-level GRANTs missing from 0001_init.sql.
-- Discovered by G1 cloud verification (2026-12-20): without these grants,
-- PostgREST returns 403 (42501) for authenticated/anon before RLS is even
-- evaluated. Local PGlite tests did not expose this. Already applied to the
-- isolated test project cosmo-3-test; this file solidifies it in the repo so
-- fresh environments do not repeat the defect. RLS remains the row-level gate.

grant usage on schema public to anon, authenticated;
grant select on public.knowledge_nodes to anon, authenticated;
grant select, insert, update, delete on public.profiles to authenticated;
grant select, insert, update, delete on public.wrong_problems to authenticated;
grant select, insert, update, delete on public.variants to authenticated;
grant select, insert, update, delete on public.attempts to authenticated;
grant select, insert, update, delete on public.user_knowledge_states to authenticated;
revoke truncate, references, trigger on all tables in schema public from anon, authenticated;

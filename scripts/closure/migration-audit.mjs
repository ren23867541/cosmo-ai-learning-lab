#!/usr/bin/env node
// Closure item 5: migration relationship audit. Local PGlite only;
// NEVER touches the cloud cosmo-3-test project.
// Proves: 0003 depends on 0001 (fails alone), order 0001->0002->0003 works,
// 0002 grants old tables, 0003 grants its own new tables, no conflict,
// dual-account RLS on the two new tables, re-run behaviour recorded honestly.
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const ROOT = process.cwd();
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
let passed = 0, failed = 0;
const results = [];
async function check(name, fn) {
  try {
    const d = await fn(); passed++;
    results.push({ name, pass: true, detail: d ?? '' });
    console.log(`[PASS] ${name}${d ? ` — ${d}` : ''}`);
  } catch (e) {
    failed++;
    results.push({ name, pass: false, detail: e.message });
    console.log(`[FAIL] ${name} — ${e.message}`);
  }
}
const eq = (a, e, l) => { if (String(a) !== String(e)) throw new Error(`${l}: expected ${e}, got ${a}`); };

const STUB = `
  CREATE ROLE authenticated NOLOGIN;
  CREATE ROLE anon NOLOGIN;
  CREATE SCHEMA auth;
  CREATE TABLE auth.users (id uuid PRIMARY KEY, email text UNIQUE);
  CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
    SELECT CASE WHEN NULLIF(current_setting('request.jwt.claim.sub', true),'') IS NULL THEN NULL
                ELSE current_setting('request.jwt.claim.sub', true)::uuid END;
  $$;
  GRANT USAGE ON SCHEMA auth TO authenticated, anon;
  GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated, anon;
  INSERT INTO auth.users VALUES ('${A}','fictional-a@cosmo.local'),('${B}','fictional-b@cosmo.local');
`;

const m1 = fs.readFileSync(path.join(ROOT, 'supabase/migrations/0001_init.sql'), 'utf8');
const m2 = fs.readFileSync(path.join(ROOT, 'supabase/migrations/0002_grants.sql'), 'utf8');
const m3 = fs.readFileSync(path.join(ROOT, 'phase2a-evidence/0003_phase2a.proposed.sql'), 'utf8');

// 1. Dependency proof: 0003 alone on a fresh DB must fail (needs 0001 enums/tables).
{
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.waitReady;
  await db.exec(STUB);
  await check('0003 alone FAILS on fresh DB (depends on 0001 enums/tables)', async () => {
    try { await db.exec(m3); } catch (e) { return e.message.split('\n')[0]; }
    throw new Error('0003 unexpectedly succeeded without 0001');
  });
  await db.close();
}

// 2. Canonical order 0001 -> 0002 -> 0003.
const db = new PGlite({ extensions: { pgcrypto } });
await db.waitReady;
const scalar = async (sql) => Object.values((await db.query(sql)).rows[0])[0];
async function asRole(role, uid, sql) {
  await db.exec('BEGIN');
  try {
    await db.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [uid ?? '']);
    await db.exec(`SET LOCAL ROLE ${role}`);
    const res = await db.query(sql);
    await db.exec('COMMIT');
    return res.rows;
  } catch (e) { try { await db.exec('ROLLBACK'); } catch {} throw e; }
}
const cnt = async (role, uid, sql) => Number((await asRole(role, uid, sql))[0].c);

await db.exec(STUB);
await check('0001 executes', async () => { await db.exec(m1); return '6 tables'; });
await check('0002 executes after 0001 (grants for 0001 tables)', async () => { await db.exec(m2); return 'grants applied'; });
await check('0003 proposed executes after 0001+0002 (local only, NOT cloud)', async () => {
  await db.exec(m3); return 'variant_verifications + ai_usage_ledger created';
});
await check('8 tables FORCE RLS, 29 policies total (21 + 8 new)', async () => {
  eq(await scalar(`SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relrowsecurity AND c.relforcerowsecurity`), 8, 'forced tables');
  eq(await scalar(`SELECT count(*)::int FROM pg_policies WHERE schemaname='public'`), 29, 'policies');
  return '8/29';
});
await check('grant matrix: authenticated 29 rows (21 old + 8 new), anon still taxonomy-only', async () => {
  const auth = (await db.query(`SELECT table_name, privilege_type FROM information_schema.role_table_grants
    WHERE grantee='authenticated' AND table_schema='public'`)).rows;
  eq(auth.length, 29, 'authenticated grants');
  eq(auth.filter(r => ['TRUNCATE','REFERENCES','TRIGGER'].includes(r.privilege_type)).length, 0, 'dangerous');
  const anon = (await db.query(`SELECT table_name, privilege_type FROM information_schema.role_table_grants
    WHERE grantee='anon' AND table_schema='public'`)).rows;
  eq(anon.map(r => `${r.table_name}:${r.privilege_type}`).join(','), 'knowledge_nodes:SELECT', 'anon grants');
  return 'authenticated 29, anon taxonomy SELECT only';
});
await check('dual-account RLS on new tables: B cannot read A rows', async () => {
  await asRole('authenticated', A,
    `INSERT INTO public.ai_usage_ledger(user_id,task,provider,idempotency_key) VALUES('${A}','diagnose','local','closure-audit-1')`);
  await asRole('authenticated', A,
    `INSERT INTO public.variant_verifications(user_id,generation_job_id,knowledge_node_id,verification_level,status,engine_name,engine_version)
     VALUES('${A}',gen_random_uuid(),'math-deriv-01','A_SYMBOLIC','passed','sympy','sympy-1.12')`);
  eq(await cnt('authenticated', A, 'SELECT count(*)::int c FROM public.ai_usage_ledger'), 1, 'A ledger');
  eq(await cnt('authenticated', B, 'SELECT count(*)::int c FROM public.ai_usage_ledger'), 0, 'B ledger');
  eq(await cnt('authenticated', B, 'SELECT count(*)::int c FROM public.variant_verifications'), 0, 'B verifications');
  eq(await cnt('authenticated', B, `WITH d AS (DELETE FROM public.ai_usage_ledger RETURNING 1) SELECT count(*)::int c FROM d`), 0, 'B delete ledger');
  return 'A=1, B=0/0, B delete=0';
});
await check('0002 idempotent re-run after 0003 (no conflict, grants intact)', async () => {
  await db.exec(m2);
  const auth = (await db.query(`SELECT count(*)::int c FROM information_schema.role_table_grants
    WHERE grantee='authenticated' AND table_schema='public'`)).rows[0].c;
  // 0002 ends with REVOKE truncate/references/trigger ON ALL TABLES: harmless.
  eq(auth, 29, 'grants after 0002 re-run');
  return 'still 29';
});
await check('0003 re-run behaviour recorded (create policy not idempotent)', async () => {
  try { await db.exec(m3); return 're-run succeeded (idempotent)'; }
  catch (e) { return `re-run fails as expected for a one-shot migration: ${e.message.split('\n')[0]}`; }
});

console.log(`\nMigration audit: ${passed} passed, ${failed} failed`);
fs.mkdirSync(path.join(ROOT, 'phase2a-closure-evidence'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'phase2a-closure-evidence/05-migration-audit.json'),
  JSON.stringify({ passed, failed, results }, null, 2));
await db.close();
process.exit(failed ? 1 : 0);

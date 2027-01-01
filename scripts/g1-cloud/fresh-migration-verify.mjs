#!/usr/bin/env node
// G1 follow-up: fresh-environment migration verification.
// Fresh PGlite (real PostgreSQL WASM) -> auth stub (roles + auth.users +
// auth.uid(), as Supabase platform provides) -> 0001_init.sql -> reproduce
// missing-GRANT defect -> 0002_grants.sql -> grant matrix + dual-account
// RLS key checks -> idempotent re-run of 0002.
// Unlike scripts/g1/pglite-common.mjs, this does NOT pre-grant broad table
// privileges: the only table grants come from the migration files themselves.
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const ROOT = process.cwd();
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
let passed = 0, failed = 0;
const log = (s = '') => console.log(s);
async function check(name, fn) {
  try { const d = await fn(); passed++; log(`[PASS] ${name}${d ? ` — ${d}` : ''}`); }
  catch (e) { failed++; log(`[FAIL] ${name} — ${e.message}`); }
}
const eq = (a, e, l) => { if (String(a) !== String(e)) throw new Error(`${l}: expected ${e}, got ${a}`); };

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

log('========================================================================');
log('COSMO 3.0 G1 follow-up: fresh-env migration 0001+0002 verification');
log(`Timestamp: ${new Date().toISOString()}`);
log(`PostgreSQL: ${await scalar('SELECT version()')}`);
log('========================================================================');

// Platform-provided stub only: roles, auth schema/users/uid, execute on uid.
await db.exec(`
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
`);

const m1 = fs.readFileSync(path.join(ROOT, 'supabase/migrations/0001_init.sql'), 'utf8');
const m2 = fs.readFileSync(path.join(ROOT, 'supabase/migrations/0002_grants.sql'), 'utf8');

await check('0001_init.sql executes on fresh DB', async () => { await db.exec(m1); return `${m1.length} bytes`; });
await check('6 tables ENABLE+FORCE RLS, 21 policies, 17 taxonomy rows', async () => {
  eq(await scalar(`SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relrowsecurity AND c.relforcerowsecurity`), 6, 'forced tables');
  eq(await scalar(`SELECT count(*)::int FROM pg_policies WHERE schemaname='public'`), 21, 'policies');
  eq(await scalar(`SELECT count(*)::int FROM public.knowledge_nodes`), 17, 'taxonomy');
  return '6/21/17';
});
await check('DEFECT REPRODUCED pre-0002: authenticated SELECT wrong_problems = permission denied', async () => {
  try { await asRole('authenticated', A, 'SELECT count(*)::int c FROM public.wrong_problems'); }
  catch (e) { if (/permission denied/i.test(e.message)) return e.message.split('\n')[0]; throw e; }
  throw new Error('expected permission denied, query succeeded');
});
await check('DEFECT REPRODUCED pre-0002: anon SELECT knowledge_nodes = permission denied', async () => {
  try { await asRole('anon', null, 'SELECT count(*)::int c FROM public.knowledge_nodes'); }
  catch (e) { if (/permission denied/i.test(e.message)) return e.message.split('\n')[0]; throw e; }
  throw new Error('expected permission denied, query succeeded');
});

await check('0002_grants.sql executes', async () => { await db.exec(m2); return `${m2.length} bytes`; });
await check('grant matrix: anon only knowledge_nodes SELECT', async () => {
  const rows = (await db.query(`SELECT table_name, privilege_type FROM information_schema.role_table_grants
    WHERE grantee='anon' AND table_schema='public' ORDER BY 1,2`)).rows;
  eq(rows.map(r => `${r.table_name}:${r.privilege_type}`).join(','), 'knowledge_nodes:SELECT', 'anon grants');
  return 'knowledge_nodes:SELECT only';
});
await check('grant matrix: authenticated CRUD x5 user tables + taxonomy SELECT, no TRUNCATE/REFERENCES/TRIGGER', async () => {
  const rows = (await db.query(`SELECT table_name, privilege_type FROM information_schema.role_table_grants
    WHERE grantee='authenticated' AND table_schema='public' ORDER BY 1,2`)).rows;
  eq(rows.length, 21, 'authenticated grant rows (5x4+1)');
  const bad = rows.filter(r => ['TRUNCATE','REFERENCES','TRIGGER'].includes(r.privilege_type));
  eq(bad.length, 0, 'dangerous privileges');
  return '21 grants, 0 dangerous';
});
await check('0002 idempotent re-run succeeds (cloud re-apply safe)', async () => { await db.exec(m2); return 'second run ok'; });

// Dual-account RLS key matrix (post-grants, denials must come from RLS)
await check('A inserts own profile + wrong_problem', async () => {
  await asRole('authenticated', A, `INSERT INTO public.profiles(id,user_id) VALUES('${A}','${A}')`);
  const rows = await asRole('authenticated', A,
    `INSERT INTO public.wrong_problems(user_id,chapter_id,knowledge_node_id,stem)
     VALUES('${A}','deriv','math-deriv-01','fictional stem') RETURNING id::text AS id`);
  globalThis.__prob = rows[0].id; return 'inserted';
});
await check('A reads own wrong_problem = 1', async () =>
  eq(await cnt('authenticated', A, 'SELECT count(*)::int c FROM public.wrong_problems'), 1, 'A count') ?? '1 row');
await check('B reads A wrong_problems/profiles = 0/0', async () => {
  eq(await cnt('authenticated', B, 'SELECT count(*)::int c FROM public.wrong_problems'), 0, 'B problems');
  eq(await cnt('authenticated', B, 'SELECT count(*)::int c FROM public.profiles'), 0, 'B profiles');
  return '0/0';
});
await check('B update/delete A wrong_problem = 0 rows, data intact', async () => {
  eq(await cnt('authenticated', B, `WITH u AS (UPDATE public.wrong_problems SET stem='hacked' RETURNING 1) SELECT count(*)::int c FROM u`), 0, 'B update');
  eq(await cnt('authenticated', B, `WITH d AS (DELETE FROM public.wrong_problems RETURNING 1) SELECT count(*)::int c FROM d`), 0, 'B delete');
  eq(await cnt('authenticated', A, 'SELECT count(*)::int c FROM public.wrong_problems'), 1, 'A intact');
  return '0/0, intact';
});
await check('B forged user_id=A insert rejected by RLS', async () => {
  try {
    await asRole('authenticated', B,
      `INSERT INTO public.wrong_problems(user_id,chapter_id,knowledge_node_id,stem) VALUES('${A}','deriv','math-deriv-01','forged')`);
  } catch (e) { if (/row-level security/i.test(e.message)) return 'RLS rejected'; throw e; }
  throw new Error('forged insert succeeded');
});
await check('anon taxonomy SELECT = 17, anon wrong_problems = permission denied (no grant)', async () => {
  eq(await cnt('anon', null, 'SELECT count(*)::int c FROM public.knowledge_nodes'), 17, 'anon taxonomy');
  try { await asRole('anon', null, 'SELECT count(*)::int c FROM public.wrong_problems'); }
  catch (e) { if (/permission denied/i.test(e.message)) return '17 + denied'; throw e; }
  throw new Error('anon read user table');
});
await check('B inserts own profile (not locked out)', async () => {
  await asRole('authenticated', B, `INSERT INTO public.profiles(id,user_id) VALUES('${B}','${B}')`);
  return 'ok';
});

log('========================================================================');
log(`RESULT: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

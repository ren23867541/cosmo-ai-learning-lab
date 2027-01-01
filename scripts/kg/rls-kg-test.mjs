#!/usr/bin/env node
// COSMO 3.0 Knowledge Graph: local PostgreSQL (PGlite) migration + dual-account RLS + GRANT matrix
// Executes canonical migration chain: 0001_init.sql -> 0002_grants.sql -> 0003_knowledge_graph.sql
// Verifies:
//   - Idempotent re-execution of 0003_knowledge_graph.sql
//   - 24 canonical system relations readable by anon & authenticated, immutable by clients
//   - Custom relations isolated strictly by auth.uid() = user_id (User B cannot read/update/delete A's edges)
//   - problem_knowledge_links strictly isolated AND blocks cross-tenant problem_id linking
//   - knowledge_graph_node_summary view honors security_invoker RLS isolation
//   - Explicit GRANTs & REVOKEs prevent PostgREST 403 / dangerous privileges
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const ROOT = process.cwd();
const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const PROB_A = 'aaaa1111-1111-4111-8111-111111111111';
const PROB_B = 'bbbb2222-2222-4222-8222-222222222221';

let passed = 0;
let failed = 0;

async function check(name, fn) {
  try {
    const detail = await fn();
    passed++;
    console.log(`[PASS] ${name}${detail ? ` — ${detail}` : ''}`);
  } catch (err) {
    failed++;
    console.log(`[FAIL] ${name} — ${err.message}`);
  }
}

function eq(actual, expected, label) {
  if (String(actual) !== String(expected)) {
    throw new Error(`${label}: expected ${expected}, got ${actual}`);
  }
}

async function expectError(db, role, uid, sql, pattern, label) {
  try {
    await asRole(db, role, uid, sql);
  } catch (err) {
    if (pattern.test(err.message)) {
      return err.message.split('\n')[0];
    }
    throw new Error(`${label}: rejected with unexpected error: ${err.message}`);
  }
  throw new Error(`${label}: expected rejection, SQL succeeded`);
}

let db;
async function asRole(targetDb, role, uid, sql) {
  await targetDb.exec('BEGIN');
  try {
    await targetDb.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [uid ?? '']);
    await targetDb.exec(`SET LOCAL ROLE ${role}`);
    const res = await targetDb.query(sql);
    await targetDb.exec('COMMIT');
    return res.rows;
  } catch (err) {
    try { await targetDb.exec('ROLLBACK'); } catch {}
    throw err;
  }
}

const scalar = async (sql) => Object.values((await db.query(sql)).rows[0])[0];
const cnt = async (role, uid, sql) => Number((await asRole(db, role, uid, sql))[0].c);

async function main() {
  console.log('========================================================================');
  console.log('COSMO 3.0 Knowledge Graph: PGlite Migration + Dual-Account RLS + GRANTs');
  console.log('========================================================================');

  db = new PGlite({ extensions: { pgcrypto } });
  await db.waitReady;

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
    INSERT INTO auth.users (id, email) VALUES
      ('${USER_A}', 'kg-a@cosmo.local'),
      ('${USER_B}', 'kg-b@cosmo.local');
  `);

  const m1 = fs.readFileSync(path.join(ROOT, 'supabase/migrations/0001_init.sql'), 'utf8');
  const m2 = fs.readFileSync(path.join(ROOT, 'supabase/migrations/0002_grants.sql'), 'utf8');
  const m3 = fs.readFileSync(path.join(ROOT, 'supabase/migrations/0003_knowledge_graph.sql'), 'utf8');

  await check('0001 -> 0002 -> 0003_knowledge_graph migration chain executes cleanly', async () => {
    await db.exec(m1);
    await db.exec(m2);
    await db.exec(m3);
    return 'applied cleanly';
  });

  await check('0003_knowledge_graph is idempotent on re-run', async () => {
    await db.exec(m3);
    return 're-run succeeded';
  });

  await check('FORCE RLS enabled on knowledge_relations and problem_knowledge_links', async () => {
    const n = await scalar(`
      SELECT count(*)::int FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relrowsecurity AND c.relforcerowsecurity
        AND c.relname IN ('knowledge_relations', 'problem_knowledge_links')
    `);
    eq(n, 2, 'forced tables');
    return '2/2 forced RLS';
  });

  await check('explicit GRANT matrix: anon reads taxonomy+relations only, no dangerous privileges', async () => {
    const anonGrants = (await db.query(`
      SELECT table_name, privilege_type FROM information_schema.role_table_grants
      WHERE grantee = 'anon' AND table_schema = 'public'
      ORDER BY table_name, privilege_type
    `)).rows.map((r) => `${r.table_name}:${r.privilege_type}`).join(',');
    eq(anonGrants, 'knowledge_nodes:SELECT,knowledge_relations:SELECT', 'anon grants');

    const dangerous = await scalar(`
      SELECT count(*)::int FROM information_schema.role_table_grants
      WHERE grantee IN ('anon', 'authenticated')
        AND table_schema = 'public'
        AND privilege_type IN ('TRUNCATE', 'REFERENCES', 'TRIGGER')
    `);
    eq(dangerous, 0, 'dangerous privileges');
    return anonGrants;
  });

  await check('24 canonical system relations readable by anon and authenticated', async () => {
    eq(await cnt('anon', null, 'SELECT count(*)::int c FROM public.knowledge_relations'), 24, 'anon');
    eq(await cnt('authenticated', USER_A, 'SELECT count(*)::int c FROM public.knowledge_relations'), 24, 'auth A');
    return '24 canonical edges';
  });

  await check('clients cannot insert system relations or self-loops', async () => {
    await expectError(
      db, 'authenticated', USER_A,
      `INSERT INTO public.knowledge_relations(id,user_id,source_node_id,target_node_id,relation_type,is_system)
       VALUES('hack-sys', NULL, 'math-deriv-01', 'math-seq-01', 'related', true)`,
      /row-level security policy/i,
      'forged system relation'
    );
    await expectError(
      db, 'authenticated', USER_A,
      `INSERT INTO public.knowledge_relations(id,user_id,source_node_id,target_node_id,relation_type,is_system)
       VALUES('self-loop', '${USER_A}', 'math-deriv-01', 'math-deriv-01', 'related', false)`,
      /chk_kr_no_self_loop/i,
      'self loop'
    );
    return 'system spoof & self-loop blocked';
  });

  await check('User A creates custom relation; invisible to User B & anon; B cannot mutate', async () => {
    await asRole(db, 'authenticated', USER_A, `
      INSERT INTO public.knowledge_relations(id,user_id,source_node_id,target_node_id,relation_type,weight,rationale,is_system)
      VALUES('rel-user-a-1', '${USER_A}', 'math-trig-01', 'math-deriv-01', 'related', 0.75, '三角求导常考', false)
    `);
    eq(await cnt('authenticated', USER_A, 'SELECT count(*)::int c FROM public.knowledge_relations'), 25, 'A count');
    eq(await cnt('authenticated', USER_B, 'SELECT count(*)::int c FROM public.knowledge_relations'), 24, 'B count');
    eq(await cnt('anon', null, 'SELECT count(*)::int c FROM public.knowledge_relations'), 24, 'anon count');
    eq(await cnt('authenticated', USER_B,
      `WITH d AS (DELETE FROM public.knowledge_relations WHERE id='rel-user-a-1' RETURNING 1) SELECT count(*)::int c FROM d`),
      0, 'B delete');
    eq(await cnt('authenticated', USER_A,
      `WITH u AS (UPDATE public.knowledge_relations SET rationale='tamper' WHERE id='rel-sys-deriv-01-02' RETURNING 1) SELECT count(*)::int c FROM u`),
      0, 'A mutate system');
    return 'A=25, B=24, system immutable';
  });

  await check('problem_knowledge_links: A links own problem; B cannot read or cross-link A problem', async () => {
    await asRole(db, 'authenticated', USER_A, `
      INSERT INTO public.wrong_problems(id,user_id,chapter_id,knowledge_node_id,stem)
      VALUES('${PROB_A}', '${USER_A}', 'ch-deriv', 'math-deriv-03', 'A的导数单调性题')
    `);
    await asRole(db, 'authenticated', USER_B, `
      INSERT INTO public.wrong_problems(id,user_id,chapter_id,knowledge_node_id,stem)
      VALUES('${PROB_B}', '${USER_B}', 'ch-seq', 'math-seq-03', 'B的数列题')
    `);
    await asRole(db, 'authenticated', USER_A, `
      INSERT INTO public.problem_knowledge_links(user_id,problem_id,knowledge_node_id,link_role,note)
      VALUES('${USER_A}', '${PROB_A}', 'math-deriv-01', 'prerequisite_gap', '复合求导漏链式法则')
    `);
    eq(await cnt('authenticated', USER_A, 'SELECT count(*)::int c FROM public.problem_knowledge_links'), 1, 'A links');
    eq(await cnt('authenticated', USER_B, 'SELECT count(*)::int c FROM public.problem_knowledge_links'), 0, 'B links');

    // Cross-tenant attack: B tries to insert a link pointing to A's problem_id using B's own user_id
    await expectError(
      db, 'authenticated', USER_B,
      `INSERT INTO public.problem_knowledge_links(user_id,problem_id,knowledge_node_id,link_role,note)
       VALUES('${USER_B}', '${PROB_A}', 'math-deriv-01', 'secondary', '跨租户盗链')`,
      /row-level security policy/i,
      'cross-tenant problem link'
    );
    await expectError(
      db, 'anon', null,
      `SELECT count(*)::int c FROM public.problem_knowledge_links`,
      /permission denied/i,
      'anon select pkl'
    );
    return 'strict tenant & problem-ownership isolation verified';
  });

  await check('knowledge_graph_node_summary security_invoker view isolates A vs B counts', async () => {
    const rowsA = await asRole(db, 'authenticated', USER_A, `
      SELECT knowledge_node_id, primary_problem_count, extra_link_count
      FROM public.knowledge_graph_node_summary
      WHERE knowledge_node_id IN ('math-deriv-03', 'math-deriv-01', 'math-seq-03')
      ORDER BY knowledge_node_id
    `);
    const mapA = Object.fromEntries(rowsA.map((r) => [r.knowledge_node_id, r]));
    eq(mapA['math-deriv-03'].primary_problem_count, 1, 'A deriv-03 primary');
    eq(mapA['math-deriv-01'].extra_link_count, 1, 'A deriv-01 extra');
    eq(mapA['math-seq-03'].primary_problem_count, 0, 'A cannot see B seq-03');

    const rowsB = await asRole(db, 'authenticated', USER_B, `
      SELECT knowledge_node_id, primary_problem_count, extra_link_count
      FROM public.knowledge_graph_node_summary
      WHERE knowledge_node_id IN ('math-deriv-03', 'math-deriv-01', 'math-seq-03')
      ORDER BY knowledge_node_id
    `);
    const mapB = Object.fromEntries(rowsB.map((r) => [r.knowledge_node_id, r]));
    eq(mapB['math-deriv-03'].primary_problem_count, 0, 'B cannot see A deriv-03');
    eq(mapB['math-deriv-01'].extra_link_count, 0, 'B cannot see A deriv-01 extra');
    eq(mapB['math-seq-03'].primary_problem_count, 1, 'B seq-03 primary');
    return 'view strictly honors RLS per user';
  });

  console.log(`\nKG RLS RESULT: ${passed} passed, ${failed} failed, ${passed + failed} total`);
  await db.close();
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error('FATAL', err);
  process.exit(2);
});

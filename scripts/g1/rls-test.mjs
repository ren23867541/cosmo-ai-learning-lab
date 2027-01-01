#!/usr/bin/env node
// COSMO 3.0 G1 Task 1: dual-account RLS isolation test on local real PostgreSQL.
// Engine: PGlite (PostgreSQL WASM build) — real PG engine, real RLS enforcement.
// This is LOCAL verification only; it does NOT prove a cloud Supabase project.
// apt postgresql install was attempted first and hung on the egress proxy
// (see G1 report); PGlite is the documented fallback.
import fs from 'node:fs';
import path from 'node:path';
import { createDb, setupSchema, asRole, scalar, ROOT, USER_A, USER_B, USER_C } from './pglite-common.mjs';

const lines = [];
const log = (s = '') => { lines.push(s); console.log(s); };
let passed = 0, failed = 0;
async function check(name, fn) {
  try {
    const detail = await fn();
    passed++; log(`[PASS] ${name}${detail ? ` — ${detail}` : ''}`);
  } catch (err) {
    failed++; log(`[FAIL] ${name} — ${err.message}`);
  }
}
function eq(actual, expected, label) {
  if (String(actual) !== String(expected))
    throw new Error(`${label}: expected ${expected}, got ${actual}`);
}
async function expectRlsReject(db, role, uid, sql, label) {
  try {
    await asRole(db, role, uid, sql);
  } catch (err) {
    if (/row-level security policy/i.test(err.message))
      return `rejected by RLS: ${err.message.split('\n')[0]}`;
    throw new Error(`${label}: rejected but NOT by RLS: ${err.message}`);
  }
  throw new Error(`${label}: expected RLS rejection, SQL succeeded`);
}
const cnt = async (db, role, uid, sql) =>
  Number((await asRole(db, role, uid, sql))[0].c);

const PROB_A = 'aaaa1111-1111-4111-8111-111111111111';
const PROB_B = 'bbbb2222-2222-4222-8222-222222222221';
const VAR_A = 'aaaa3333-1111-4111-8111-111111111111';
const ATT_A = 'aaaa4444-1111-4111-8111-111111111111';
const UKS_A = 'aaaa5555-1111-4111-8111-111111111111';

async function main() {
  log('========================================================================');
  log('COSMO 3.0 G1 Task 1: local PostgreSQL migration + dual-account RLS matrix');
  log(`Timestamp: ${new Date().toISOString()}`);
  log('Engine: PGlite (real PostgreSQL, WASM build) + unmodified 0001_init.sql');
  log('NOTE: local PG verification != cloud Supabase verification. Storage bucket');
  log('      policies in the migration are commented SQL and are NOT tested here.');
  log('========================================================================');

  const db = await createDb();
  log(`PostgreSQL version: ${await scalar(db, 'SELECT version()')}`);
  await setupSchema(db);
  log('Auth stub + migration + grants applied. Fictional users A/B/C seeded.');

  await check('6/6 public tables ENABLE + FORCE row level security', async () => {
    const n = await scalar(db, `SELECT count(*)::int FROM pg_class c
      JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relrowsecurity AND c.relforcerowsecurity
        AND c.relname IN ('profiles','knowledge_nodes','wrong_problems','variants','attempts','user_knowledge_states')`);
    eq(n, 6, 'forced RLS tables'); return '6/6';
  });
  await check('21 RLS policies present (4x5 user tables + 1 taxonomy read)', async () => {
    eq(await scalar(db, `SELECT count(*)::int FROM pg_policies WHERE schemaname='public'`), 21, 'policies');
    return '21 policies';
  });
  await check('role switch is really non-superuser authenticated + uid claim', async () => {
    const rows = await asRole(db, 'authenticated', USER_A,
      `SELECT current_user AS u, auth.uid()::text AS uid,
              (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) AS is_super`);
    eq(rows[0].u, 'authenticated', 'current_user');
    eq(rows[0].uid, USER_A, 'auth.uid()');
    eq(rows[0].is_super, false, 'rolsuper');
    return 'authenticated, rolsuper=false';
  });

  log('--- knowledge_nodes (read-only taxonomy) ---');
  await check('authenticated SELECTs 17 nodes', async () => {
    eq(await cnt(db, 'authenticated', USER_A, 'SELECT count(*)::int c FROM public.knowledge_nodes'), 17, 'count');
    return '17 rows';
  });
  await check('anon (no claim) SELECTs 17 nodes', async () => {
    eq(await cnt(db, 'anon', null, 'SELECT count(*)::int c FROM public.knowledge_nodes'), 17, 'count');
    return '17 rows';
  });
  await check('authenticated INSERT node rejected by RLS', () =>
    expectRlsReject(db, 'authenticated', USER_A,
      `INSERT INTO public.knowledge_nodes(id,chapter_id,chapter_name,name) VALUES('hack','x','x','x')`, 'insert node'));
  await check('anon INSERT node rejected by RLS', () =>
    expectRlsReject(db, 'anon', null,
      `INSERT INTO public.knowledge_nodes(id,chapter_id,chapter_name,name) VALUES('hack2','x','x','x')`, 'anon insert node'));
  await check('authenticated UPDATE node affects 0 rows', async () => {
    eq(await cnt(db, 'authenticated', USER_A,
      `WITH u AS (UPDATE public.knowledge_nodes SET name='hacked' WHERE id='math-deriv-01' RETURNING 1) SELECT count(*)::int c FROM u`), 0, 'updated');
    return '0 rows';
  });
  await check('authenticated DELETE node affects 0 rows', async () => {
    eq(await cnt(db, 'authenticated', USER_A,
      `WITH d AS (DELETE FROM public.knowledge_nodes WHERE id='math-deriv-01' RETURNING 1) SELECT count(*)::int c FROM d`), 0, 'deleted');
    return '0 rows';
  });

  const tables = [
    {
      name: 'profiles',
      insertA: `INSERT INTO public.profiles(id,user_id,nickname,grade) VALUES('${USER_A}','${USER_A}','虚构同学A','高二')`,
      forgeB: `INSERT INTO public.profiles(id,user_id,nickname) VALUES('${USER_B}','${USER_A}','伪造')`,
      idCol: `id='${USER_A}'`,
      updateSet: `nickname='A自己改的'`,
    },
    {
      name: 'wrong_problems',
      insertA: `INSERT INTO public.wrong_problems(id,user_id,chapter_id,knowledge_node_id,stem,my_answer,correct_answer)
                VALUES('${PROB_A}','${USER_A}','ch-deriv','math-deriv-03','虚构题A: 求单调区间','错解A','正解A')`,
      forgeB: `INSERT INTO public.wrong_problems(user_id,chapter_id,knowledge_node_id,stem)
               VALUES('${USER_A}','ch-deriv','math-deriv-03','B伪造A的题')`,
      idCol: `id='${PROB_A}'`,
      updateSet: `stem='A自己改的题面'`,
    },
    {
      name: 'variants',
      insertA: `INSERT INTO public.variants(id,user_id,problem_id,knowledge_node_id,tier,stem)
                VALUES('${VAR_A}','${USER_A}','${PROB_A}','math-deriv-03','L1','虚构变式A')`,
      forgeB: `INSERT INTO public.variants(user_id,problem_id,knowledge_node_id,tier,stem)
               VALUES('${USER_A}','${PROB_A}','math-deriv-03','L1','B伪造变式')`,
      idCol: `id='${VAR_A}'`,
      updateSet: `stem='A自己改的变式'`,
    },
    {
      name: 'attempts',
      insertA: `INSERT INTO public.attempts(id,user_id,problem_id,variant_id,knowledge_node_id,tier,is_correct)
                VALUES('${ATT_A}','${USER_A}','${PROB_A}','mock-l1','math-deriv-03','L1',true)`,
      forgeB: `INSERT INTO public.attempts(user_id,problem_id,variant_id,knowledge_node_id,tier,is_correct)
               VALUES('${USER_A}','${PROB_A}','mock-l1','math-deriv-03','L1',true)`,
      idCol: `id='${ATT_A}'`,
      updateSet: `is_correct=false`,
    },
    {
      name: 'user_knowledge_states',
      insertA: `INSERT INTO public.user_knowledge_states(id,user_id,knowledge_node_id,status)
                VALUES('${UKS_A}','${USER_A}','math-deriv-03','learning')`,
      forgeB: `INSERT INTO public.user_knowledge_states(user_id,knowledge_node_id,status)
               VALUES('${USER_A}','math-trig-01','mastered')`,
      idCol: `id='${UKS_A}'`,
      updateSet: `status='consolidating'`,
    },
  ];

  for (const t of tables) {
    log(`--- ${t.name} ---`);
    await check(`${t.name}: A INSERTs own row`, async () => {
      await asRole(db, 'authenticated', USER_A, t.insertA); return 'insert ok';
    });
    await check(`${t.name}: A SELECTs own row (1)`, async () => {
      eq(await cnt(db, 'authenticated', USER_A,
        `SELECT count(*)::int c FROM public.${t.name} WHERE ${t.idCol}`), 1, 'A select');
      return '1 row';
    });
    await check(`${t.name}: B SELECTs A's row (0, invisible)`, async () => {
      eq(await cnt(db, 'authenticated', USER_B,
        `SELECT count(*)::int c FROM public.${t.name} WHERE ${t.idCol}`), 0, 'B select');
      return '0 rows';
    });
    await check(`${t.name}: B UPDATE A's row affects 0`, async () => {
      eq(await cnt(db, 'authenticated', USER_B,
        `WITH u AS (UPDATE public.${t.name} SET ${t.updateSet} WHERE ${t.idCol} RETURNING 1) SELECT count(*)::int c FROM u`), 0, 'B update');
      return '0 rows';
    });
    await check(`${t.name}: B DELETE A's row affects 0`, async () => {
      eq(await cnt(db, 'authenticated', USER_B,
        `WITH d AS (DELETE FROM public.${t.name} WHERE ${t.idCol} RETURNING 1) SELECT count(*)::int c FROM d`), 0, 'B delete');
      return '0 rows';
    });
    await check(`${t.name}: B INSERT forged user_id=A rejected by RLS`, () =>
      expectRlsReject(db, 'authenticated', USER_B, t.forgeB, `forge ${t.name}`));
    await check(`${t.name}: anon SELECTs 0 user rows`, async () => {
      eq(await cnt(db, 'anon', null, `SELECT count(*)::int c FROM public.${t.name}`), 0, 'anon select');
      return '0 rows';
    });
    await check(`${t.name}: A UPDATE own row affects 1`, async () => {
      eq(await cnt(db, 'authenticated', USER_A,
        `WITH u AS (UPDATE public.${t.name} SET ${t.updateSet} WHERE ${t.idCol} RETURNING 1) SELECT count(*)::int c FROM u`), 1, 'A update');
      return '1 row';
    });
  }

  log('--- cross-checks ---');
  await check('profiles: id != auth.uid() INSERT rejected (A inserts id=B,user_id=A)', () =>
    expectRlsReject(db, 'authenticated', USER_A,
      `INSERT INTO public.profiles(id,user_id,nickname) VALUES('${USER_B}','${USER_A}','x')`, 'id mismatch'));
  await check('B creates own problem; B sees exactly own 1, A still sees own 1', async () => {
    await asRole(db, 'authenticated', USER_B,
      `INSERT INTO public.wrong_problems(id,user_id,chapter_id,knowledge_node_id,stem)
       VALUES('${PROB_B}','${USER_B}','ch-seq','math-seq-01','虚构题B')`);
    eq(await cnt(db, 'authenticated', USER_B, 'SELECT count(*)::int c FROM public.wrong_problems'), 1, 'B total');
    eq(await cnt(db, 'authenticated', USER_A, 'SELECT count(*)::int c FROM public.wrong_problems'), 1, 'A total');
    return 'each sees only own';
  });
  await check('C INSERT + DELETE own profile (delete-own path)', async () => {
    await asRole(db, 'authenticated', USER_C,
      `INSERT INTO public.profiles(id,user_id,nickname) VALUES('${USER_C}','${USER_C}','临时C')`);
    eq(await cnt(db, 'authenticated', USER_C,
      `WITH d AS (DELETE FROM public.profiles WHERE id='${USER_C}' RETURNING 1) SELECT count(*)::int c FROM d`), 1, 'C delete');
    return 'deleted 1';
  });
  await check("A's problem content intact after B's attacks (only A's own update applied)", async () => {
    const rows = await asRole(db, 'authenticated', USER_A,
      `SELECT stem FROM public.wrong_problems WHERE id='${PROB_A}'`);
    eq(rows.length, 1, 'row exists');
    eq(rows[0].stem, 'A自己改的题面', 'stem');
    return `stem=${rows[0].stem}`;
  });

  log('');
  log(`RESULT: ${passed} passed, ${failed} failed, ${passed + failed} total`);
  fs.mkdirSync(path.join(ROOT, 'g1-evidence'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'g1-evidence/rls-test-output.txt'), lines.join('\n') + '\n');
  await db.close();
  process.exit(failed ? 1 : 0);
}
main().catch((err) => { console.error('FATAL', err); process.exit(2); });

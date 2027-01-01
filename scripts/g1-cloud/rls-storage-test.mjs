// G1 cloud retest step 2+3: two fictional users, real Auth JWTs, PostgREST
// RLS isolation matrix + problem-images storage isolation.
//
// Provisioning note: project has mailer_autoconfirm=false and fictional
// emails cannot receive confirmation mail (signup also hit the built-in
// email rate limit: HTTP 429). Users are therefore provisioned directly in
// auth.users as already-confirmed (equivalent to dashboard "Add user" with
// auto-confirm), then logged in through the real Auth password grant to
// obtain genuine JWTs. No service_role key is used anywhere.
// Test passwords are random, memory-only, never printed or written.
import { randomBytes, randomUUID } from 'node:crypto';
import { pgViaProxy } from './pg-tunnel.mjs';

const BASE = 'https://yhlonodsijmtbtkqiwnx.supabase.co';
const ANON = 'sb_publishable_owIgn1Z3BXwujSXp8UiI7A_L0Qrux2Q';
const suffix = randomBytes(4).toString('hex');

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log('PASS', name, detail); }
  else { fail++; console.log('FAIL', name, detail); }
}

async function provision(email, password) {
  const c = await pgViaProxy({ host: 'db.yhlonodsijmtbtkqiwnx.supabase.co', port: 5432, user: 'postgres' });
  try {
    const id = randomUUID();
    await c.query(
      `insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
         email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
         confirmation_token, recovery_token, email_change_token_new, email_change,
         is_sso_user, is_anonymous)
       values ('00000000-0000-0000-0000-000000000000', $1::uuid, 'authenticated', 'authenticated',
         $2::text, crypt($3::text, gen_salt('bf')), now(),
         '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now(),
         '', '', '', '', false, false)`,
      [id, email, password]);
    await c.query(
      `insert into auth.identities (provider_id, user_id, identity_data, provider, created_at, updated_at)
       values ($1::text, $2::uuid, jsonb_build_object('sub', $1::text, 'email', $3::text, 'email_verified', true), 'email', now(), now())`,
      [id, id, email]);
    return id;
  } finally { await c.end(); }
}

async function login(email, password) {
  const r = await fetch(`${BASE}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, token: j.access_token || null, userId: j.user?.id || null, err: j.error_description || j.msg || '' };
}

function headers(token) {
  return { apikey: ANON, Authorization: `Bearer ${token || ANON}`, 'Content-Type': 'application/json', Prefer: 'return=representation' };
}
async function rest(method, path, token, body) {
  const r = await fetch(`${BASE}/rest/v1/${path}`, {
    method, headers: headers(token), body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: r.status, json, text: text.slice(0, 200) };
}

// --- provision + login -------------------------------------------------------
const users = {};
for (const who of ['a', 'b']) {
  const email = `cosmo-g1-${who}-${suffix}@example.com`;
  const password = randomBytes(18).toString('base64url') + 'Aa1!';
  const id = await provision(email, password);
  const s = await login(email, password);
  users[who] = { email, id, token: s.token };
  check(`auth login ${who} real JWT`, s.status === 200 && !!s.token && s.userId === id,
    `http=${s.status} jwt_len=${s.token ? s.token.length : 0} user=${id.slice(0, 8)}…`);
}
const A = users.a, B = users.b;

// --- A creates own data across all user tables ------------------------------
let r = await rest('POST', 'profiles', A.token, { id: A.id, user_id: A.id, nickname: 'G1虚构A' });
check('A insert own profile', r.status === 201 && r.json?.length === 1, `http=${r.status}`);
r = await rest('POST', 'wrong_problems', A.token, {
  user_id: A.id, chapter_id: 'ch-deriv', knowledge_node_id: 'math-deriv-01',
  stem: 'G1虚构题: 求 f(x)=x^2 的导数', is_demo_seed: true,
});
check('A insert own wrong_problem', r.status === 201 && r.json?.length === 1, `http=${r.status}`);
const problemId = r.json?.[0]?.id;
r = await rest('POST', 'variants', A.token, {
  user_id: A.id, problem_id: problemId, knowledge_node_id: 'math-deriv-01', tier: 'L1',
  stem: 'G1虚构变式: 求 f(x)=x^3 的导数',
});
check('A insert own variant', r.status === 201 && r.json?.length === 1, `http=${r.status}`);
r = await rest('POST', 'attempts', A.token, {
  user_id: A.id, problem_id: problemId, variant_id: 'g1-cloud-test', knowledge_node_id: 'math-deriv-01',
  tier: 'L1', user_answer: '3x^2', is_correct: true,
});
check('A insert own attempt', r.status === 201 && r.json?.length === 1, `http=${r.status}`);
r = await rest('POST', 'user_knowledge_states', A.token, { user_id: A.id, knowledge_node_id: 'math-deriv-01' });
check('A insert own knowledge_state', r.status === 201 && r.json?.length === 1, `http=${r.status}`);

// --- B cannot read A ---------------------------------------------------------
for (const tbl of ['profiles', 'wrong_problems', 'variants', 'attempts', 'user_knowledge_states']) {
  r = await rest('GET', `${tbl}?user_id=eq.${A.id}&select=*`, B.token);
  check(`B read A ${tbl} = 0 rows`, r.status === 200 && Array.isArray(r.json) && r.json.length === 0,
    `http=${r.status} rows=${r.json?.length}`);
}
// --- B cannot modify/delete A ------------------------------------------------
r = await rest('PATCH', `wrong_problems?id=eq.${problemId}`, B.token, { stem: 'B篡改' });
check('B update A wrong_problem = 0 rows', r.status === 200 && r.json?.length === 0, `http=${r.status} rows=${r.json?.length}`);
r = await rest('DELETE', `wrong_problems?id=eq.${problemId}`, B.token);
check('B delete A wrong_problem = 0 rows', r.status === 200 && r.json?.length === 0, `http=${r.status} rows=${r.json?.length}`);
r = await rest('GET', `wrong_problems?id=eq.${problemId}&select=stem`, A.token);
check('A problem intact after B attempts', r.json?.length === 1 && r.json[0].stem.includes('G1虚构题'), `rows=${r.json?.length}`);
// --- forged user_id insert ----------------------------------------------------
r = await rest('POST', 'wrong_problems', B.token, {
  user_id: A.id, chapter_id: 'ch-deriv', knowledge_node_id: 'math-deriv-01', stem: 'B伪造A',
});
check('B forged user_id=A insert rejected', r.status === 401 || r.status === 403, `http=${r.status} ${r.text.slice(0, 80)}`);
// --- anon isolation -----------------------------------------------------------
r = await rest('GET', `wrong_problems?select=*`, null);
check('anon read wrong_problems = 0 rows', (r.status === 200 && r.json?.length === 0) || r.status === 401, `http=${r.status} rows=${r.json?.length}`);
r = await rest('POST', 'wrong_problems', null, {
  user_id: A.id, chapter_id: 'ch-deriv', knowledge_node_id: 'math-deriv-01', stem: 'anon伪造',
});
check('anon insert rejected', r.status === 401 || r.status === 403, `http=${r.status}`);
r = await rest('GET', 'knowledge_nodes?select=id', null);
check('anon read knowledge_nodes taxonomy = 17 (intended read-all)', r.status === 200 && r.json?.length === 17, `http=${r.status} rows=${r.json?.length}`);
// --- B sanity: own data works --------------------------------------------------
r = await rest('POST', 'profiles', B.token, { id: B.id, user_id: B.id, nickname: 'G1虚构B' });
check('B insert own profile', r.status === 201 && r.json?.length === 1, `http=${r.status}`);

// --- Storage isolation ---------------------------------------------------------
const objPath = `${A.id}/${problemId}/g1-test.jpg`;
// minimal JPEG (SOI + APP0 + EOI-ish payload); storage checks mime by header we send
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xd9]);
async function storage(method, path, token, body, ctype) {
  const r = await fetch(`${BASE}/storage/v1/${path}`, {
    method,
    headers: { apikey: ANON, Authorization: `Bearer ${token || ANON}`, ...(ctype ? { 'Content-Type': ctype } : {}) },
    body,
  });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: r.status, json, text: text.slice(0, 160), bytes: Buffer.byteLength(text) };
}
let s = await storage('POST', `object/problem-images/${objPath}`, A.token, jpeg, 'image/jpeg');
check('A upload own folder', s.status === 200, `http=${s.status} ${s.text}`);
s = await storage('GET', `object/problem-images/${objPath}`, A.token);
check('A download own object', s.status === 200, `http=${s.status}`);
s = await storage('GET', `object/problem-images/${objPath}`, B.token);
check('B download A object denied', s.status === 400 || s.status === 401 || s.status === 403 || s.status === 404, `http=${s.status}`);
s = await storage('GET', `object/problem-images/${objPath}`, null);
check('anon download A object denied', s.status === 400 || s.status === 401 || s.status === 403 || s.status === 404, `http=${s.status}`);
s = await storage('POST', `object/problem-images/${objPath}`, B.token, jpeg, 'image/jpeg');
check('B upload into A folder denied', s.status !== 200, `http=${s.status}`);
s = await storage('POST', `object/sign/problem-images/${objPath}`, B.token, JSON.stringify({ expiresIn: 900 }), 'application/json');
check('B sign URL for A object denied', s.status !== 200 || !s.json?.signedURL, `http=${s.status}`);
s = await storage('POST', `object/sign/problem-images/${objPath}`, A.token, JSON.stringify({ expiresIn: 900 }), 'application/json');
check('A sign URL own object (TTL 900)', s.status === 200 && !!s.json?.signedURL, `http=${s.status}`);
s = await storage('DELETE', `object/problem-images/${objPath}`, B.token);
const afterBDelete = await storage('GET', `object/problem-images/${objPath}`, A.token);
check('B delete A object ineffective', afterBDelete.status === 200, `b_delete_http=${s.status} a_download_http=${afterBDelete.status}`);
s = await storage('DELETE', `object/problem-images/${objPath}`, A.token);
check('A delete own object (cleanup)', s.status === 200, `http=${s.status}`);

console.log(`SUMMARY pass=${pass} fail=${fail} total=${pass + fail}`);
console.log('test users kept (fictional):', A.email, B.email);
process.exit(fail ? 1 : 0);

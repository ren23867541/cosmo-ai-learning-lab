#!/usr/bin/env node
// COSMO 3.0 G1 Task 4: backup -> wipe -> restore drill on local PostgreSQL (PGlite).
// Backup = PGlite dumpDataDir('gzip') full data-directory archive (the PGlite
// equivalent of a physical backup; there is no pg_dump in this environment —
// apt postgresql could not be installed through the egress proxy, see report).
// Drill: seed fictional data -> checksum -> dump to file -> close & discard DB ->
// verify a fresh empty DB has no tables -> restore from dump file -> checksum
// must match, RLS policies must still exist and still isolate users.
import fs from 'node:fs';
import path from 'node:path';
import { createDb, setupSchema, asRole, scalar, ROOT, USER_A, USER_B } from './pglite-common.mjs';

const lines = [];
const log = (s = '') => { lines.push(s); console.log(s); };
const TABLES = ['profiles', 'knowledge_nodes', 'wrong_problems', 'variants', 'attempts', 'user_knowledge_states'];

async function checksums(db) {
  const out = {};
  for (const t of TABLES) {
    const rows = (await db.query(
      `SELECT count(*)::int AS c,
              coalesce(md5(string_agg(id::text, ',' ORDER BY id::text)), 'empty') AS h
       FROM public.${t}`)).rows;
    out[t] = `${rows[0].c}:${rows[0].h}`;
  }
  out._policies = String(await scalar(db,
    `SELECT count(*)::int FROM pg_policies WHERE schemaname='public'`));
  return out;
}

async function main() {
  const t0 = Date.now();
  log('========================================================================');
  log('COSMO 3.0 G1 Task 4: backup / wipe / restore drill (local PGlite PostgreSQL)');
  log(`Timestamp: ${new Date().toISOString()}`);
  log('========================================================================');

  const backupDir = path.join(ROOT, 'g1-evidence/backup');
  fs.mkdirSync(backupDir, { recursive: true });
  const backupFile = path.join(backupDir, 'cosmo-g1-backup.tar.gz');

  // 1. Build + seed fictional data
  let db = await createDb();
  log(`Engine: ${await scalar(db, 'SELECT version()')}`);
  await setupSchema(db);
  await asRole(db, 'authenticated', USER_A,
    `INSERT INTO public.profiles(id,user_id,nickname) VALUES('${USER_A}','${USER_A}','虚构同学A')`);
  await asRole(db, 'authenticated', USER_A,
    `INSERT INTO public.wrong_problems(id,user_id,chapter_id,knowledge_node_id,stem)
     VALUES('aaaa1111-1111-4111-8111-111111111111','${USER_A}','ch-deriv','math-deriv-03','虚构题A')`);
  await asRole(db, 'authenticated', USER_B,
    `INSERT INTO public.wrong_problems(id,user_id,chapter_id,knowledge_node_id,stem)
     VALUES('bbbb2222-2222-4222-8222-222222222221','${USER_B}','ch-seq','math-seq-01','虚构题B')`);
  const before = await checksums(db);
  log('Pre-backup checksums (rows:md5-of-ids):');
  for (const [k, v] of Object.entries(before)) log(`  ${k} = ${v}`);

  // 2. Backup
  const tBackup = Date.now();
  const dump = await db.dumpDataDir('gzip');
  const buf = Buffer.from(await dump.arrayBuffer());
  fs.writeFileSync(backupFile, buf);
  log(`Backup written: ${backupFile} (${buf.length} bytes, ${Date.now() - tBackup} ms)`);

  // 3. Wipe: close and discard; a fresh DB must be empty
  await db.close();
  db = null;
  const empty = await createDb();
  const emptyTables = await scalar(empty,
    `SELECT count(*)::int FROM pg_tables WHERE schemaname='public'`);
  log(`After wipe, fresh DB public tables = ${emptyTables} (expected 0)`);
  await empty.close();
  if (Number(emptyTables) !== 0) throw new Error('wipe verification failed');

  // 4. Restore from backup file
  const tRestore = Date.now();
  const blob = new Blob([fs.readFileSync(backupFile)], { type: 'application/x-gzip' });
  const restored = await createDb({ loadDataDir: blob });
  log(`Restore completed in ${Date.now() - tRestore} ms`);
  const after = await checksums(restored);
  log('Post-restore checksums:');
  for (const [k, v] of Object.entries(after)) log(`  ${k} = ${v}`);

  let ok = true;
  for (const k of Object.keys(before)) {
    if (before[k] !== after[k]) { ok = false; log(`MISMATCH ${k}: ${before[k]} != ${after[k]}`); }
  }
  log(ok ? 'Checksum comparison: ALL MATCH' : 'Checksum comparison: FAILED');

  // 5. RLS still isolates after restore
  const bSees = Number((await asRole(restored, 'authenticated', USER_B,
    'SELECT count(*)::int c FROM public.wrong_problems'))[0].c);
  const aSees = Number((await asRole(restored, 'authenticated', USER_A,
    'SELECT count(*)::int c FROM public.wrong_problems'))[0].c);
  log(`Post-restore RLS: A sees ${aSees} problem(s), B sees ${bSees} problem(s) (expected 1 / 1, own only)`);
  if (aSees !== 1 || bSees !== 1) ok = false;

  await restored.close();
  log(`Total drill time: ${Date.now() - t0} ms`);
  log(`RESULT: ${ok ? 'PASS' : 'FAIL'}`);
  fs.writeFileSync(path.join(ROOT, 'g1-evidence/backup-restore-output.txt'), lines.join('\n') + '\n');
  process.exit(ok ? 0 : 1);
}
main().catch((err) => { console.error('FATAL', err); process.exit(2); });

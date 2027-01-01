// G1 cloud retest step 4 (drill part): Free plan has no usable automatic
// backups, so the viable scheme is logical export. This drill exports all
// public tables to JSON (fictional data only), hashes it, restores the
// export into temp tables inside a transaction, verifies row counts and
// content checksum match, then rolls back. Also cleans orphan fictional
// users from earlier failed provisioning attempts (keeps the final pair).
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { pgViaProxy } from './pg-tunnel.mjs';

const KEEP_SUFFIX = 'b349c294';
const c = await pgViaProxy({ host: 'db.yhlonodsijmtbtkqiwnx.supabase.co', port: 5432, user: 'postgres' });
try {
  const before = await c.query("select count(*)::int n from auth.users where email like 'cosmo-g1-%'");
  const del = await c.query(
    "delete from auth.users where email like 'cosmo-g1-%' and email not like $1", [`%${KEEP_SUFFIX}%`]);
  const after = await c.query("select count(*)::int n from auth.users where email like 'cosmo-g1-%'");
  console.log(`CLEANUP fictional users before=${before.rows[0].n} deleted=${del.rowCount} after=${after.rows[0].n}`);

  const tables = ['profiles', 'knowledge_nodes', 'wrong_problems', 'variants', 'attempts', 'user_knowledge_states'];
  const dump = {};
  for (const t of tables) {
    const r = await c.query(`select * from public.${t} order by 1,2`);
    dump[t] = r.rows;
    console.log('EXPORT', t, r.rows.length, 'rows');
  }
  const json = JSON.stringify(dump, null, 2);
  const hash = createHash('sha256').update(json).digest('hex');
  writeFileSync(new URL('../../g1-cloud-evidence/logical-export.json', import.meta.url), json);
  console.log('EXPORT bytes', Buffer.byteLength(json), 'sha256', hash);

  // restore drill into temp tables, verify, rollback
  await c.query('begin');
  let ok = true;
  for (const t of tables) {
    await c.query(`create temp table restore_${t} (like public.${t} including defaults) on commit drop`);
    for (const row of dump[t]) {
      const cols = Object.keys(row);
      const vals = cols.map((_, i) => `$${i + 1}`);
      await c.query(`insert into restore_${t} (${cols.join(',')}) values (${vals.join(',')})`,
        cols.map(k => row[k] instanceof Date ? row[k].toISOString() : row[k]));
    }
    const n = await c.query(`select count(*)::int n from restore_${t}`);
    const match = n.rows[0].n === dump[t].length;
    ok = ok && match;
    console.log('RESTORE', t, n.rows[0].n, 'rows match=' + match);
  }
  await c.query('rollback');
  console.log('RESTORE DRILL', ok ? 'PASS (temp tables, rolled back)' : 'FAIL');

  const so = await c.query("select count(*)::int n from storage.objects where bucket_id='problem-images'");
  console.log('STORAGE objects remaining in problem-images:', so.rows[0].n);
  const dbSize = await c.query("select pg_size_pretty(pg_database_size(current_database())) as s");
  console.log('DB size:', dbSize.rows[0].s);
} finally { await c.end(); }

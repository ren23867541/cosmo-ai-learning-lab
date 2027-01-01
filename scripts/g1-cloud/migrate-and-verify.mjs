// G1 cloud retest step 1: run 0001_init.sql on the isolated Supabase test
// project via HTTP CONNECT tunnel (sandbox blocks direct TCP), then create
// the private problem-images bucket + storage policies from the migration's
// section 6 specification, and verify schema/RLS/seed state.
// DB password comes from PGPASSWORD env only; never printed or written.
import { readFileSync } from 'node:fs';
import { pgViaProxy } from './pg-tunnel.mjs';

const ref = 'yhlonodsijmtbtkqiwnx';
const sql = readFileSync(new URL('../../supabase/migrations/0001_init.sql', import.meta.url), 'utf8');

const storageSql = `
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('problem-images', 'problem-images', false, 5242880,
        array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "storage_problem_images_select_own" on storage.objects;
create policy "storage_problem_images_select_own"
  on storage.objects for select
  using (bucket_id = 'problem-images'
         and auth.uid()::text = (storage.foldername(name))[1]);

drop policy if exists "storage_problem_images_insert_own" on storage.objects;
create policy "storage_problem_images_insert_own"
  on storage.objects for insert
  with check (bucket_id = 'problem-images'
              and auth.uid()::text = (storage.foldername(name))[1]);

drop policy if exists "storage_problem_images_update_own" on storage.objects;
create policy "storage_problem_images_update_own"
  on storage.objects for update
  using (bucket_id = 'problem-images'
         and auth.uid()::text = (storage.foldername(name))[1])
  with check (bucket_id = 'problem-images'
              and auth.uid()::text = (storage.foldername(name))[1]);

drop policy if exists "storage_problem_images_delete_own" on storage.objects;
create policy "storage_problem_images_delete_own"
  on storage.objects for delete
  using (bucket_id = 'problem-images'
         and auth.uid()::text = (storage.foldername(name))[1]);
`;

const c = await pgViaProxy({ host: `db.${ref}.supabase.co`, port: 5432, user: 'postgres' });
try {
  const pre = await c.query(
    "select table_name from information_schema.tables where table_schema='public' order by 1");
  console.log('PRE public tables:', pre.rows.map(r => r.table_name).join(',') || '(none)');

  const t0 = Date.now();
  await c.query(sql);
  console.log('MIGRATION 0001_init.sql executed OK in', Date.now() - t0, 'ms, bytes', Buffer.byteLength(sql));

  const t1 = Date.now();
  await c.query(storageSql);
  console.log('STORAGE bucket+policies SQL executed OK in', Date.now() - t1, 'ms');

  const tables = await c.query(`
    select c.relname as tbl, c.relrowsecurity as rls, c.relforcerowsecurity as forced,
           (select count(*)::int from pg_policies p where p.schemaname='public' and p.tablename=c.relname) as policies
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relkind='r' order by 1`);
  for (const r of tables.rows) console.log('TABLE', r.tbl, 'rls=' + r.rls, 'forced=' + r.forced, 'policies=' + r.policies);

  const seed = await c.query('select count(*)::int as n, count(*) filter (where is_fallback)::int as fb from public.knowledge_nodes');
  console.log('SEED knowledge_nodes:', seed.rows[0].n, 'fallback:', seed.rows[0].fb);

  const bucket = await c.query("select id, public, file_size_limit, allowed_mime_types from storage.buckets where id='problem-images'");
  console.log('BUCKET', JSON.stringify(bucket.rows[0] || null));

  const sp = await c.query("select policyname, cmd from pg_policies where schemaname='storage' and tablename='objects' order by 1");
  for (const r of sp.rows) console.log('STORAGE POLICY', r.policyname, r.cmd);

  const ver = await c.query('select version() as v');
  console.log('PG VERSION', String(ver.rows[0].v).slice(0, 60));
} finally {
  await c.end();
}

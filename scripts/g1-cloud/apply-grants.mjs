// G1 cloud retest finding: 0001_init.sql defines RLS policies but no table
// GRANTs, so PostgREST roles (anon/authenticated) get 403 permission denied
// before RLS is even evaluated. This applies the missing grants to the
// isolated test project. RLS remains the row-level gate.
// Recommended: fold this SQL into the migration set as 0002_grants.sql.
import { pgViaProxy } from './pg-tunnel.mjs';

const grantsSql = `
grant usage on schema public to anon, authenticated;
grant select on public.knowledge_nodes to anon, authenticated;
grant select, insert, update, delete on public.profiles to authenticated;
grant select, insert, update, delete on public.wrong_problems to authenticated;
grant select, insert, update, delete on public.variants to authenticated;
grant select, insert, update, delete on public.attempts to authenticated;
grant select, insert, update, delete on public.user_knowledge_states to authenticated;
`;

const c = await pgViaProxy({ host: 'db.yhlonodsijmtbtkqiwnx.supabase.co', port: 5432, user: 'postgres' });
try {
  await c.query(grantsSql);
  console.log('GRANTS applied OK');
  const r = await c.query(`
    select table_name, grantee, string_agg(privilege_type, ',' order by privilege_type) as privs
    from information_schema.role_table_grants
    where table_schema='public' and grantee in ('anon','authenticated')
    group by 1,2 order by 1,2`);
  for (const row of r.rows) console.log('GRANT', row.table_name, row.grantee, row.privs);
} finally { await c.end(); }

// Shared setup for G1 local PostgreSQL tests.
// Engine: PGlite = real PostgreSQL compiled to WASM (NOT a mock, NOT cloud Supabase).
// The unmodified supabase/migrations/0001_init.sql is executed against it with a
// minimal Supabase auth stub (auth.users + auth.uid() reading request.jwt.claim.sub).
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

export const ROOT = process.cwd();
export const USER_A = '11111111-1111-4111-8111-111111111111';
export const USER_B = '22222222-2222-4222-8222-222222222222';
export const USER_C = '33333333-3333-4333-8333-333333333333';

export async function createDb(options = {}) {
  const db = new PGlite({ extensions: { pgcrypto }, ...options });
  await db.waitReady;
  return db;
}

export async function setupSchema(db) {
  await db.exec(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
    END $$;
    CREATE SCHEMA IF NOT EXISTS auth;
    CREATE TABLE IF NOT EXISTS auth.users (id uuid PRIMARY KEY, email text UNIQUE);
    CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT CASE WHEN NULLIF(current_setting('request.jwt.claim.sub', true),'') IS NULL THEN NULL
                  ELSE current_setting('request.jwt.claim.sub', true)::uuid END;
    $$;
  `);
  const migration = fs.readFileSync(
    path.join(ROOT, 'supabase/migrations/0001_init.sql'), 'utf8');
  await db.exec(migration);
  // Grant broad table privileges so every denial below is provably from RLS,
  // not from missing GRANTs (mirrors Supabase authenticated/anon grants).
  await db.exec(`
    GRANT USAGE ON SCHEMA public, auth TO authenticated, anon;
    GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated, anon;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO anon;
    INSERT INTO auth.users (id, email) VALUES
      ('${USER_A}','fictional-a@cosmo.local'),
      ('${USER_B}','fictional-b@cosmo.local'),
      ('${USER_C}','fictional-c@cosmo.local')
    ON CONFLICT (id) DO NOTHING;
  `);
}

// Run one SQL statement as a non-superuser role with a simulated JWT sub claim,
// inside a transaction (COMMIT on success, ROLLBACK on error).
export async function asRole(db, role, uid, sql) {
  await db.exec('BEGIN');
  try {
    await db.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [uid ?? '']);
    await db.exec(`SET LOCAL ROLE ${role}`);
    const res = await db.query(sql);
    await db.exec('COMMIT');
    return res.rows;
  } catch (err) {
    try { await db.exec('ROLLBACK'); } catch { /* already aborted */ }
    throw err;
  }
}

export async function scalar(db, sql) {
  const rows = (await db.query(sql)).rows;
  return Object.values(rows[0])[0];
}

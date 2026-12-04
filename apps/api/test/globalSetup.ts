/**
 * Creates (if needed) and migrates the `aegis_test` database, then exposes its app-role URL to the tests.
 * Needs the compose Postgres running (`npm run stack:up`) and DATABASE_OWNER_URL / DATABASE_URL in the root .env.
 */
import postgres from 'postgres';
import type { TestProject } from 'vitest/node';
import { migrate } from '@aegis/db/migrate';

declare module 'vitest' {
  interface ProvidedContext { testDatabaseUrl: string }
}

const swapDb = (url: string, db: string) => { const u = new URL(url); u.pathname = `/${db}`; return u.toString(); };

export default async function setup(project: TestProject) {
  process.loadEnvFile?.(new URL('../../../.env', import.meta.url));
  const owner = process.env.DATABASE_OWNER_URL, app = process.env.DATABASE_URL;
  if (!owner || !app) throw new Error('DATABASE_OWNER_URL and DATABASE_URL must be set (root .env) to run API integration tests');
  const admin = postgres(swapDb(owner, 'postgres'), { max: 1, onnotice: () => undefined });
  const [exists] = await admin`select 1 from pg_database where datname = 'aegis_test'`;
  if (!exists) await admin.unsafe('create database aegis_test');
  await admin.end();
  await migrate(swapDb(owner, 'aegis_test'), process.env.AEGIS_APP_DB_PASSWORD, () => undefined);
  project.provide('testDatabaseUrl', swapDb(app, 'aegis_test'));
}

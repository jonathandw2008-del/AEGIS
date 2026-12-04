/**
 * Applies drizzle/*.sql in order (tracked in _aegis_migrations), then sets the application role's login
 * password and pre-creates telemetry partitions. Runs as the database owner (DATABASE_OWNER_URL).
 */
import fs from 'node:fs';
import path from 'node:path';
import postgres from 'postgres';

const dir = path.resolve(import.meta.dirname, '../drizzle');

export async function migrate(url: string, password?: string, log = console.log) {
  const sql = postgres(url, { max: 1, onnotice: () => undefined });
  try {
    await sql`create table if not exists _aegis_migrations (name text primary key, applied_at timestamptz not null default now())`;
    const done = new Set((await sql<{ name: string }[]>`select name from _aegis_migrations`).map((r) => r.name));
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
    for (const f of files) {
      if (done.has(f)) continue;
      const body = fs.readFileSync(path.join(dir, f), 'utf8').replaceAll('--> statement-breakpoint', '');
      await sql.begin(async (tx) => {
        await tx.unsafe(body).simple();
        await tx`insert into _aegis_migrations (name) values (${f})`;
      });
      log(`applied ${f}`);
    }
    if (password) await sql.unsafe(`alter role aegis_app with login password '${password.replace(/'/g, "''")}'`);
    const now = new Date();
    for (const m of [0, 1]) {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + m, 1)).toISOString().slice(0, 10);
      await sql`select aegis_ensure_telemetry_partition(${d}::date)`;
    }
    log('migrations complete');
  } finally {
    await sql.end();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const ownerUrl = process.env.DATABASE_OWNER_URL;
  if (!ownerUrl) throw new Error('DATABASE_OWNER_URL is not set');
  await migrate(ownerUrl, process.env.AEGIS_APP_DB_PASSWORD);
}

import postgres from 'postgres';
import type { RoleId } from '@aegis/core/auth/roles';

export type Sql = postgres.Sql;
export type Tx = postgres.TransactionSql;

/** Connect as the application role (row-level security applies). */
export function connect(url = process.env.DATABASE_URL, opts: postgres.Options<Record<string, postgres.PostgresType>> = {}): Sql {
  if (!url) throw new Error('DATABASE_URL is not set');
  return postgres(url, { max: 10, onnotice: () => undefined, transform: { undefined: null }, ...opts });
}

/** Who a transaction acts for. `system` is the trusted server itself (jobs, seed, world load). */
export interface DbContext {
  role: RoleId | 'system';
  operatorId: string | null;
  zones: string[];
}
export const SYSTEM: DbContext = { role: 'system', operatorId: null, zones: [] };

export const pgTextArray = (xs: string[]) => `{${xs.map((x) => `"${x.replace(/["\\]/g, '\\$&')}"`).join(',')}}`;

/** Apply a context to the current transaction (SET LOCAL semantics). Analysts drop to the SELECT-only role. */
export async function setContext(tx: Tx, ctx: DbContext) {
  await tx`select set_config('app.role', ${ctx.role}, true), set_config('app.operator_id', ${ctx.operatorId ?? ''}, true), set_config('app.zones', ${pgTextArray(ctx.zones)}, true)`;
  if (ctx.role === 'analyst') await tx`set local role aegis_readonly`;
  else await tx`reset role`;
}

/** Run `fn` in a transaction scoped to `ctx`; row-level security filters everything it reads and writes. */
export async function withContext<T>(sql: Sql, ctx: DbContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return sql.begin(async (tx) => {
    await setContext(tx, ctx);
    return fn(tx);
  }) as Promise<T>;
}

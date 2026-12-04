/**
 * Seeds the database from the same demo seed the browser uses (@aegis/core seedWorld), so demo and
 * server mode start from identical data. `npm run db:seed` seeds an empty database; `--reset` replaces the world.
 */
import { seedWorld, emptyWorld } from '@aegis/core/engine/world';
import { DEPOTS, VEHICLES } from '@aegis/core/data/depots';
import { syncRegions } from './regions';
import { connect, setContext, SYSTEM, type Sql } from './client';
import { appendAudit, loadWorld, persistDiff } from './worldStore';
import { createSeedData } from '@aegis/core/data/seed';
import type { Tx } from './client';

/** Replace the shared world with the demo seed. Audit history is append-only and is kept. */
export async function seedDatabase(sql: Sql, opts: { reset?: boolean; actor?: string; actorId?: string | null } = {}) {
  return sql.begin(async (tx) => {
    await setContext(tx, SYSTEM);
    await tx`select pg_advisory_xact_lock(42)`;
    // Regions are configuration: always kept in step with packages/core (idempotent upsert).
    await syncRegions(tx);
    const [{ n }] = await tx<{ n: number }[]>`select count(*)::int as n from world_entities`;
    if (n > 0 && !opts.reset) return { seeded: false, backfilled: await backfillDepotStock(tx) };

    await tx`delete from world_entities`;
    await tx`delete from sync_keys`;
    await tx`delete from sync_receipts`;
    await tx`delete from alerts`;
    await tx`delete from model_runs`;
    const depotRegion = new Map(DEPOTS.map((d) => [d.id, d.region]));
    await tx`insert into vehicles ${tx(VEHICLES.map((v) => ({ id: v.id, home_depot_id: v.homeDepotId, mode: v.mode, callsign: v.callsign, region: depotRegion.get(v.homeDepotId) ?? null })), 'id', 'home_depot_id', 'mode', 'callsign', 'region')}
      on conflict (id) do update set home_depot_id = excluded.home_depot_id, mode = excluded.mode, callsign = excluded.callsign, region = excluded.region`;

    const { events: _e, ...world } = seedWorld();
    void _e;
    // Operators: keep existing accounts (and their OIDC links) on reset; otherwise create the demo directory.
    const [{ ops }] = await tx<{ ops: number }[]>`select count(*)::int as ops from operators`;
    // A 'null' baseline so every collection and setting row is written, not just those differing from defaults.
    const before = { ...emptyWorld(), categories: [], coefficients: null, thresholds: null, simulatedDays: -1, seq: -1 } as unknown as ReturnType<typeof emptyWorld>;
    if (ops > 0) {
      const current = await tx<{ id: string }[]>`select id from operators`;
      before.operators = world.operators.filter((o) => current.some((c) => c.id === o.id));
      world.operators = before.operators;
    }
    const seq = await persistDiff(tx, before, world, { actor: opts.actor ?? 'System seed', actorId: opts.actorId ?? null, deviceId: 'server' });
    await appendAudit(tx, [{ action: opts.reset ? 'Demo reset' : 'Database seeded', entityType: 'settings', entityId: 'world', summary: 'Shared world loaded from the AEGIS demo seed' }], { actor: opts.actor ?? 'System seed', actorId: opts.actorId ?? null, deviceId: 'server' });
    return { seeded: true, seq };
  });
}

/**
 * Worlds created before stock was held per district depot get the seeded depot rows; the network totals (centralStock)
 * are recalculated from them so the two always agree. Idempotent: does nothing once depot rows exist.
 */
async function backfillDepotStock(tx: Tx): Promise<boolean> {
  const [{ d }] = await tx<{ d: number }[]>`select count(*)::int as d from world_entities where collection = 'depotStock'`;
  if (d > 0) return false;
  const before = await loadWorld(tx);
  const { depotStock, centralStock } = createSeedData();
  const meta = { actor: 'System seed', actorId: null, deviceId: 'server' };
  await persistDiff(tx, before, { ...before, depotStock, centralStock }, meta);
  await appendAudit(tx, [{ action: 'Depot stock initialised', entityType: 'settings', entityId: 'depotStock', summary: 'Stock is now held per district depot; network totals recalculated from the four depots' }], meta);
  return true;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const sql = connect(process.env.DATABASE_OWNER_URL ?? process.env.DATABASE_URL);
  const res = await seedDatabase(sql, { reset: process.argv.includes('--reset') });
  console.log(res.seeded ? `seeded (seq ${res.seq})` : `world already present${'backfilled' in res && res.backfilled ? ' — district depot stock initialised' : ''} — use --reset to replace it`);
  await sql.end();
}

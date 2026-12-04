/**
 * Server mode (simulation: false) must never synthesise external data: without feeds, weather and river levels are
 * UNAVAILABLE, no weather/gauge rule fires, derived outputs are MODELLED (not SIMULATED), and only verified field
 * reports can raise flood risk. Demo mode (default) keeps the simulated series.
 */
import { describe, expect, it } from 'vitest';
import { runModel } from './modelService';
import { seedWorld } from '../engine/world';

const world = () => ({ ...seedWorld(), offline: false, lastSyncAt: null });

describe('server mode provenance', () => {
  it('labels missing feeds UNAVAILABLE and invents no weather or gauge values', () => {
    const m = runModel({ ...world(), simulation: false });
    expect([...m.env.weather.values()].every((w) => w.source === 'UNAVAILABLE' && w.disruption === 0)).toBe(true);
    expect(m.env.hydro.every((h) => h.source === 'UNAVAILABLE' && h.history.length === 0 && h.forecast.length === 0)).toBe(true);
    expect(m.env.source).toBe('UNAVAILABLE');
    const sources = new Set([...m.env.roads.map((r) => r.source), ...m.alerts.map((a) => a.source), ...m.telemetry.map((t) => t.source)]);
    expect(sources.has('SIMULATED')).toBe(false);
    expect(m.env.roads.filter((r) => r.source !== 'MANUAL').every((r) => r.source === 'MODELLED')).toBe(true);
    // No weather- or gauge-driven road reasons without a source.
    expect(m.env.roads.some((r) => r.reasons.some((x) => /m \(danger|m \(warning|rainfall|wind|Flight ceiling/.test(x)))).toBe(false);
  });

  it('uses real feeds when present and labels them by source', () => {
    const w = world();
    const fetchedAt = new Date().toISOString();
    const days = Array.from({ length: 15 }, (_, day) => ({ day, rainfallMm: 2, tempMaxC: 30, tempMinC: 22, windKph: 10, visibilityKm: 10, condition: 'cloudy' as const }));
    const observedWeather = Object.fromEntries(w.communities.map((c) => [c.id, { source: 'LIVE' as const, provider: 'Open-Meteo', fetchedAt, days }]));
    const m = runModel({ ...w, simulation: false, observedWeather, observedGauges: { 'g-jiadhal': { source: 'LIVE', provider: 'test', fetchedAt, levelM: 3.9 } } });
    expect(m.env.source).toBe('LIVE');
    expect(m.env.weather.get(w.communities[0].id)!.rainfallMm).toBe(2);
    const j = m.env.hydroById.get('g-jiadhal')!;
    expect(j).toMatchObject({ source: 'LIVE', levelM: 3.9, risk: 'critical' });
    expect(m.alerts.find((a) => a.id === 'flood:g-jiadhal')?.source).toBe('MODELLED');
  });

  it('verified flood reports still count without a gauge feed, with no invented level', () => {
    const w = world();
    const report = { ...w.reports[0], id: 'FR-T1', communityId: 'c-gogamukh', status: 'verified' as const, category: 'flood' as const, payload: { gaugeId: 'g-jiadhal', waterLevelRiseM: 1 } };
    const m = runModel({ ...w, reports: [...w.reports, report as never], simulation: false });
    const j = m.env.hydroById.get('g-jiadhal')!;
    expect(j).toMatchObject({ source: 'UNAVAILABLE', reportedFlooding: true, risk: 'warning', levelM: 0 });
    expect(m.env.roads.find((r) => r.gaugeId === 'g-jiadhal')!.status).not.toBe('open');
    const alert = m.alerts.find((a) => a.id === 'flood:g-jiadhal')!;
    expect(alert.detail).toMatch(/level is unknown/);
    expect(m.byId.get('c-gogamukh')!.environment.reasons.join(' ')).toMatch(/no gauge feed/);
  });

  it('demo mode keeps the simulated series', () => {
    const m = runModel(world());
    expect(m.env.source).toBe('SIMULATED');
    expect(m.env.hydro.every((h) => h.source === 'SIMULATED' || h.source === 'MANUAL')).toBe(true);
  });
});

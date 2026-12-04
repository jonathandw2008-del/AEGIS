/**
 * Data-feed adapters. Each returns readings tagged with their true source; nothing is labelled LIVE unless it
 * came from a real external feed. The default `simulated` adapters write nothing. Server-side model runs then
 * treat the source as UNAVAILABLE (nothing synthesised) unless AEGIS_SIMULATED_FEEDS=true; the browser demo mode
 * fills it with its transparent rule-based simulation labelled SIMULATED.
 */
import type { ObservedGauge, ObservedWeather, WeatherDay } from '@aegis/core/types/index';
import type { Community } from '@aegis/core/types/index';

export interface WeatherAdapter { name: string; fetch(communities: Community[]): Promise<Record<string, ObservedWeather>> }
export interface GaugeAdapter { name: string; fetch(): Promise<Record<string, ObservedGauge & { recordedAt: string }>> }

export const simulatedWeather: WeatherAdapter = { name: 'simulated', fetch: async () => ({}) };
export const simulatedGauges: GaugeAdapter = { name: 'simulated', fetch: async () => ({}) };

/** WMO weather interpretation codes → AEGIS conditions. */
function condition(code: number, rainMm: number): WeatherDay['condition'] {
  if (code >= 95) return 'storm';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  if (code === 45 || code === 48) return 'fog';
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return rainMm > 30 || [65, 67, 82].includes(code) ? 'heavy_rain' : 'rain';
  if (code >= 2) return 'cloudy';
  return 'clear';
}

/** Open-Meteo forecast API (free, no API key). Sends only each community's coordinates. */
export const openMeteo: WeatherAdapter = {
  name: 'open-meteo',
  async fetch(communities) {
    const out: Record<string, ObservedWeather> = {};
    const fetchedAt = new Date().toISOString();
    for (const c of communities) {
      const [lat, lng] = c.coordinates;
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&daily=precipitation_sum,temperature_2m_max,temperature_2m_min,wind_speed_10m_max,weather_code&hourly=visibility&forecast_days=15&timezone=UTC`;
      const res = await fetch(url, { headers: { 'User-Agent': 'aegis-worker/1.0' } });
      if (!res.ok) throw new Error(`open-meteo ${res.status} for ${c.id}`);
      const j = (await res.json()) as {
        daily: { time: string[]; precipitation_sum: number[]; temperature_2m_max: number[]; temperature_2m_min: number[]; wind_speed_10m_max: number[]; weather_code: number[] };
        hourly: { time: string[]; visibility: (number | null)[] };
      };
      const visByDay = new Map<string, number>();
      j.hourly.time.forEach((t, i) => {
        const v = j.hourly.visibility[i];
        if (v == null) return;
        const d = t.slice(0, 10);
        visByDay.set(d, Math.min(visByDay.get(d) ?? Infinity, v / 1000));
      });
      out[c.id] = {
        source: 'LIVE', provider: 'Open-Meteo', fetchedAt,
        days: j.daily.time.map((t, i) => {
          const rain = +(j.daily.precipitation_sum[i] ?? 0).toFixed(1);
          return {
            day: i, rainfallMm: rain, tempMaxC: Math.round(j.daily.temperature_2m_max[i]), tempMinC: Math.round(j.daily.temperature_2m_min[i]),
            windKph: Math.round(j.daily.wind_speed_10m_max[i]), visibilityKm: +Math.min(50, visByDay.get(t) ?? 20).toFixed(1), condition: condition(j.daily.weather_code[i], rain),
          };
        }),
      };
    }
    return out;
  },
};

/** Generic hydrology feed: GET <url> → [{ gaugeId, levelM, recordedAt }]. */
export function httpJsonGauges(url: string): GaugeAdapter {
  return {
    name: 'http-json',
    async fetch() {
      const res = await fetch(url, { headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error(`gauge feed ${res.status}`);
      const rows = (await res.json()) as { gaugeId: string; levelM: number; recordedAt?: string }[];
      const fetchedAt = new Date().toISOString();
      return Object.fromEntries(rows.filter((r) => typeof r.gaugeId === 'string' && Number.isFinite(r.levelM))
        .map((r) => [r.gaugeId, { source: 'LIVE' as const, provider: new URL(url).host, fetchedAt, levelM: r.levelM, recordedAt: r.recordedAt ?? fetchedAt }]));
    },
  };
}

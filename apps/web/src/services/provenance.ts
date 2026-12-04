import type { DataSource } from '@/types';
import { SERVER_MODE } from '@/services/api';

/**
 * Data-provenance helpers. In server mode (VITE_USE_MOCK_API=false + VITE_API_BASE_URL) records come from PostgreSQL
 * (DATABASE), model outputs are computed by the AEGIS rule-based model on those records (MODELLED), and only feeds that
 * were actually fetched are LIVE. SIMULATED is used exclusively in the browser-only demo mode.
 */
export const DEMO_MODE = !SERVER_MODE;
/** Source label for operational records (inventory, depots, operators, requests, deliveries, reports, audit). */
export const RECORD_SOURCE: DataSource = SERVER_MODE ? 'DATABASE' : 'SIMULATED';
/** Source label for rule-based model output (risk, forecasts, recommendations, alerts, road states, ETAs). */
export const MODEL_SOURCE: DataSource = SERVER_MODE ? 'MODELLED' : 'SIMULATED';

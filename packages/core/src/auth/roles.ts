import type { Region } from '../types/index';
import { REGION_NAMES } from '../data/regions';

/**
 * Centralised role & permission configuration.
 *
 * DEMO ONLY: authentication and permissions are enforced in the browser (store + UI). They shape the
 * experience but are NOT security — a production deployment must enforce the same rules on the server.
 */
export type RoleId = 'admin' | 'coordinator' | 'analyst';

export type Permission =
  | 'view.global'          // see every community (otherwise limited to assigned zones)
  | 'allocation.approve'   // approve / reject recommendations, confirm or cancel allocations, review requests
  | 'allocation.request'   // raise allocation requests for in-scope communities
  | 'inventory.edit'       // record community stock counts
  | 'inventory.central'    // all district depots, network-wide receipts and thresholds (administrator)
  | 'inventory.depot'      // edit the stock of the district depot(s) in the operator's assigned regions
  | 'population.edit'      // edit demographic group counts
  | 'report.submit'
  | 'report.verify'
  | 'delivery.manage'      // status updates, vehicle assignment, rerouting
  | 'delivery.verify'      // verify completion of a confirmed delivery (administrator)
  | 'fleet.manage'         // refuel, maintenance
  | 'road.override'
  | 'alert.manage'         // acknowledge / resolve
  | 'sync.manage'          // crisis drill, conflict resolution, discard queued changes
  | 'simulation.run'       // simulate vehicle movement
  | 'simulation.clock'     // advance the demo clock (global)
  | 'settings.system'      // thresholds, coefficients, categories
  | 'operators.manage'
  | 'demo.reset'
  | 'governance.view'
  | 'analytics.view'
  | 'export.data';

/** Route keys = path segment after /dashboard ('' is the role home). */
export type RouteKey =
  | '' | 'map' | 'environment' | 'alerts' | 'population' | 'prediction' | 'allocation' | 'routes' | 'field'
  | 'verification' | 'analytics' | 'governance' | 'reports' | 'sync' | 'operators' | 'settings';

export interface RoleConfig {
  id: RoleId;
  label: string;
  title: string;
  portal: string;
  tagline: string;
  scope: 'global' | 'zones';
  readOnly: boolean;
  permissions: Permission[];
  /** Ordered navigation: route key, label override, group. Also the list of routes the role may open. */
  nav: { key: RouteKey; label?: string; short?: string; group: string }[];
}

const ALL_PERMISSIONS: Permission[] = [
  'view.global', 'allocation.approve', 'allocation.request', 'inventory.edit', 'inventory.central', 'inventory.depot', 'population.edit', 'report.submit',
  'report.verify', 'delivery.manage', 'delivery.verify', 'fleet.manage', 'road.override', 'alert.manage', 'sync.manage', 'simulation.run', 'simulation.clock',
  'settings.system', 'operators.manage', 'demo.reset', 'governance.view', 'analytics.view', 'export.data',
];

export const ROLES: Record<RoleId, RoleConfig> = {
  admin: {
    id: 'admin',
    label: 'Administrator',
    title: 'Operations Administrator',
    portal: 'Global Command Centre',
    tagline: 'Full network view, approvals, operators and governance',
    scope: 'global',
    readOnly: false,
    permissions: ALL_PERMISSIONS,
    nav: [
      { key: '', label: 'Global Command', short: 'Command', group: 'Command' },
      { key: 'map', group: 'Command' },
      { key: 'environment', group: 'Command' },
      { key: 'alerts', group: 'Command' },
      { key: 'population', group: 'Planning' },
      { key: 'prediction', group: 'Planning' },
      { key: 'allocation', label: 'Allocation Approvals', group: 'Planning' },
      { key: 'routes', group: 'Planning' },
      { key: 'field', group: 'Field' },
      { key: 'verification', group: 'Field' },
      { key: 'analytics', group: 'Insights & control' },
      { key: 'governance', group: 'Insights & control' },
      { key: 'reports', group: 'Insights & control' },
      { key: 'operators', group: 'Insights & control' },
      { key: 'sync', group: 'Insights & control' },
      { key: 'settings', group: 'Insights & control' },
    ],
  },
  coordinator: {
    id: 'coordinator',
    label: 'Field Operator',
    title: 'Field Operator',
    portal: 'Field Operations',
    tagline: 'Assigned district: reports, tasks, deliveries, roads and requests',
    scope: 'zones',
    readOnly: false,
    permissions: [
      // Field operators maintain their own district depot's stock (inventory.depot, district-scoped) and report community
      // stock (counts, damage, receipts) for administrator verification; they never verify reports themselves.
      'allocation.request', 'inventory.depot', 'population.edit', 'report.submit', 'delivery.manage', 'fleet.manage',
      'road.override', 'alert.manage', 'sync.manage', 'simulation.run', 'export.data',
    ],
    nav: [
      { key: '', label: 'District Operations', short: 'District ops', group: 'My district' },
      { key: 'alerts', label: 'District Alerts', group: 'My district' },
      { key: 'map', label: 'District Map', group: 'My district' },
      { key: 'environment', label: 'Roads, Floods & Weather', short: 'Roads & floods', group: 'My district' },
      { key: 'field', group: 'Field work' },
      { key: 'verification', label: 'Report Status', group: 'Field work' },
      { key: 'routes', label: 'Deliveries & Vehicles', short: 'Deliveries', group: 'Field work' },
      { key: 'population', label: 'Local Population', group: 'Supply' },
      { key: 'prediction', label: 'Local Shortages', group: 'Supply' },
      { key: 'allocation', label: 'Allocation Requests', short: 'Requests', group: 'Supply' },
      { key: 'sync', group: 'Tools' },
      { key: 'reports', label: 'District Reports', group: 'Tools' },
      { key: 'settings', label: 'Profile & Preferences', short: 'Profile', group: 'Tools' },
    ],
  },
  analyst: {
    id: 'analyst',
    label: 'Analyst',
    title: 'Impact Analyst',
    portal: 'Intelligence & Analytics',
    tagline: 'Read-only analysis, forecasts and downloadable reports',
    scope: 'global',
    readOnly: true,
    permissions: ['view.global', 'governance.view', 'analytics.view', 'export.data'],
    nav: [
      { key: '', label: 'Intelligence Brief', short: 'Brief', group: 'Intelligence' },
      { key: 'analytics', label: 'Performance Analytics', group: 'Intelligence' },
      { key: 'prediction', label: 'Shortage Forecasts', short: 'Forecasts', group: 'Intelligence' },
      { key: 'population', label: 'Demographic Analysis', short: 'Demographics', group: 'Intelligence' },
      { key: 'map', label: 'GIS Risk View', group: 'Risk' },
      { key: 'environment', label: 'Weather & Hydro Risk', group: 'Risk' },
      { key: 'alerts', label: 'Alert History', group: 'Risk' },
      { key: 'routes', label: 'Fleet & Delivery Data', short: 'Fleet data', group: 'Records' },
      { key: 'governance', label: 'Decision Records', group: 'Records' },
      { key: 'reports', label: 'Analytical Reports', group: 'Records' },
      { key: 'settings', label: 'Profile & Preferences', short: 'Profile', group: 'Records' },
    ],
  },
};

export const ROLE_IDS: RoleId[] = ['admin', 'coordinator', 'analyst'];
export const REGIONS: Region[] = REGION_NAMES;

export const hasPermission = (role: RoleId | undefined, p: Permission) => !!role && ROLES[role].permissions.includes(p);
export const canOpenRoute = (role: RoleId | undefined, key: string) => !!role && ROLES[role].nav.some((n) => n.key === key);

/** Map legacy free-text role names (earlier sessions) to a role id. */
export function roleFromTitle(title: string | undefined): RoleId {
  const t = (title ?? '').toLowerCase();
  if (t.includes('analyst')) return 'analyst';
  if (t.includes('coordinator') || t.includes('field')) return 'coordinator';
  return 'admin';
}

export type Availability = 'available' | 'on_task' | 'off_duty';
export const AVAILABILITY_LABELS: Record<Availability, string> = { available: 'Available', on_task: 'On task', off_duty: 'Off duty' };

/** An operator account. Credentials are never part of this record (they live in the identity provider). */
export interface Operator {
  id: string;
  name: string;
  email: string;
  roleId: RoleId;
  zones: Region[];
  status: 'active' | 'suspended';
  /** Self-reported duty availability, visible to administrators. */
  availability: Availability;
  lastSignInAt: string | null;
}

/**
 * Default account directory (development / demonstration). Passwords are NOT stored here: in server mode they are set
 * in the identity provider by `npm run demo:accounts` from environment variables; browser-only demo mode verifies
 * salted PBKDF2 hashes (auth/demoCredentials.ts). The first three ids are the quick-access accounts.
 */
export const DEMO_OPERATORS: Operator[] = [
  { id: 'op-admin', name: 'AEGIS Administrator', email: 'admin@aegis.demo', roleId: 'admin', zones: [], status: 'active', availability: 'available', lastSignInAt: null },
  { id: 'op-kamrup', name: 'Assam Operator 01', email: 'operator.kamrup@aegis.demo', roleId: 'coordinator', zones: ['Kamrup Metropolitan'], status: 'active', availability: 'available', lastSignInAt: null },
  { id: 'op-analyst', name: 'AEGIS Analyst', email: 'analyst@aegis.demo', roleId: 'analyst', zones: [], status: 'active', availability: 'available', lastSignInAt: null },
  { id: 'op-dibrugarh', name: 'Assam Operator 02', email: 'operator.dibrugarh@aegis.demo', roleId: 'coordinator', zones: ['Dibrugarh'], status: 'active', availability: 'available', lastSignInAt: null },
  { id: 'op-dhemaji', name: 'Assam Operator 03', email: 'operator.dhemaji@aegis.demo', roleId: 'coordinator', zones: ['Dhemaji'], status: 'active', availability: 'available', lastSignInAt: null },
  { id: 'op-barpeta', name: 'Assam Operator 04', email: 'operator.barpeta@aegis.demo', roleId: 'coordinator', zones: ['Barpeta'], status: 'active', availability: 'available', lastSignInAt: null },
];

/** Accounts from earlier demo directories (fictional regions); provisioning removes them so no active user is left on a retired region. */
export const RETIRED_DEMO_ACCOUNTS = [
  { id: 'op-field', email: 'field@aegis.demo' }, { id: 'op-south', email: 'south@aegis.demo' }, { id: 'op-obs', email: 'observer@aegis.demo' },
];
/** Env variable holding each default account's development password (see .env.example). */
export const DEMO_PASSWORD_ENV: Record<string, string> = {
  'op-admin': 'DEMO_PASSWORD_ADMIN', 'op-analyst': 'DEMO_PASSWORD_ANALYST', 'op-kamrup': 'DEMO_PASSWORD_KAMRUP',
  'op-dibrugarh': 'DEMO_PASSWORD_DIBRUGARH', 'op-dhemaji': 'DEMO_PASSWORD_DHEMAJI', 'op-barpeta': 'DEMO_PASSWORD_BARPETA',
};

export const PERMISSION_LABELS: Record<Permission, string> = {
  'view.global': 'View all communities',
  'allocation.approve': 'Approve allocations & requests',
  'allocation.request': 'Raise allocation requests',
  'inventory.edit': 'Edit community inventory',
  'inventory.central': 'Edit depot inventory & thresholds',
  'inventory.depot': 'Edit district depot inventory',
  'population.edit': 'Edit population records',
  'report.submit': 'Submit field reports',
  'report.verify': 'Verify field reports',
  'delivery.manage': 'Manage deliveries & routes',
  'delivery.verify': 'Verify delivery completion',
  'fleet.manage': 'Refuel / maintain vehicles',
  'road.override': 'Override road status',
  'alert.manage': 'Acknowledge / resolve alerts',
  'sync.manage': 'Resolve sync conflicts',
  'simulation.run': 'Simulate vehicle movement',
  'simulation.clock': 'Advance demo clock',
  'settings.system': 'Change system settings',
  'operators.manage': 'Manage operators & access',
  'demo.reset': 'Reset demo data',
  'governance.view': 'View governance records',
  'analytics.view': 'View performance analytics',
  'export.data': 'Export data (CSV)',
};

import type { Region } from '../types/index';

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
  | 'inventory.central'    // receive depot stock
  | 'population.edit'      // edit demographic group counts
  | 'report.submit'
  | 'report.verify'
  | 'delivery.manage'      // status updates, vehicle assignment, rerouting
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
  'view.global', 'allocation.approve', 'allocation.request', 'inventory.edit', 'inventory.central', 'population.edit', 'report.submit',
  'report.verify', 'delivery.manage', 'fleet.manage', 'road.override', 'alert.manage', 'sync.manage', 'simulation.run', 'simulation.clock',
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
    label: 'Coordinator',
    title: 'Field Coordinator',
    portal: 'Field Operations',
    tagline: 'Assigned zones: reports, deliveries, roads and requests',
    scope: 'zones',
    readOnly: false,
    permissions: [
      'allocation.request', 'inventory.edit', 'population.edit', 'report.submit', 'report.verify', 'delivery.manage', 'fleet.manage',
      'road.override', 'alert.manage', 'sync.manage', 'simulation.run', 'export.data',
    ],
    nav: [
      { key: '', label: 'Zone Operations', short: 'Zone ops', group: 'My zones' },
      { key: 'alerts', label: 'Zone Alerts', group: 'My zones' },
      { key: 'map', label: 'Zone Map', group: 'My zones' },
      { key: 'environment', label: 'Roads, Floods & Weather', short: 'Roads & floods', group: 'My zones' },
      { key: 'field', group: 'Field work' },
      { key: 'verification', group: 'Field work' },
      { key: 'routes', label: 'Deliveries & Vehicles', short: 'Deliveries', group: 'Field work' },
      { key: 'population', label: 'Local Population', group: 'Supply' },
      { key: 'prediction', label: 'Local Shortages', group: 'Supply' },
      { key: 'allocation', label: 'Allocation Requests', short: 'Requests', group: 'Supply' },
      { key: 'sync', group: 'Tools' },
      { key: 'reports', label: 'Zone Reports', group: 'Tools' },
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
export const REGIONS: Region[] = ['North Ridge', 'Eastern Valleys', 'Western Plateau', 'Southern Foothills'];

export const hasPermission = (role: RoleId | undefined, p: Permission) => !!role && ROLES[role].permissions.includes(p);
export const canOpenRoute = (role: RoleId | undefined, key: string) => !!role && ROLES[role].nav.some((n) => n.key === key);

/** Map legacy free-text role names (earlier sessions) to a role id. */
export function roleFromTitle(title: string | undefined): RoleId {
  const t = (title ?? '').toLowerCase();
  if (t.includes('analyst')) return 'analyst';
  if (t.includes('coordinator') || t.includes('field')) return 'coordinator';
  return 'admin';
}

export interface Operator {
  id: string;
  name: string;
  email: string;
  /** Demo credential, shown on the access page. Never a real secret. */
  password: string;
  roleId: RoleId;
  zones: Region[];
  status: 'active' | 'suspended';
  lastSignInAt: string | null;
}

/** Demo operators. The first three are the quick-access accounts. */
export const DEMO_OPERATORS: Operator[] = [
  { id: 'op-admin', name: 'Alex Morgan', email: 'admin@aegis.demo', password: 'aegis-admin', roleId: 'admin', zones: [], status: 'active', lastSignInAt: null },
  { id: 'op-field', name: 'Sam Rivera', email: 'field@aegis.demo', password: 'aegis-field', roleId: 'coordinator', zones: ['North Ridge', 'Eastern Valleys'], status: 'active', lastSignInAt: null },
  { id: 'op-analyst', name: 'Jordan Lee', email: 'analyst@aegis.demo', password: 'aegis-analyst', roleId: 'analyst', zones: [], status: 'active', lastSignInAt: null },
  { id: 'op-south', name: 'Priya Nair', email: 'south@aegis.demo', password: 'aegis-south', roleId: 'coordinator', zones: ['Southern Foothills', 'Western Plateau'], status: 'active', lastSignInAt: null },
  { id: 'op-obs', name: 'Chen Wei', email: 'observer@aegis.demo', password: 'aegis-observer', roleId: 'analyst', zones: [], status: 'suspended', lastSignInAt: null },
];

export const PERMISSION_LABELS: Record<Permission, string> = {
  'view.global': 'View all communities',
  'allocation.approve': 'Approve allocations & requests',
  'allocation.request': 'Raise allocation requests',
  'inventory.edit': 'Update community inventory',
  'inventory.central': 'Receive depot stock',
  'population.edit': 'Edit population records',
  'report.submit': 'Submit field reports',
  'report.verify': 'Verify field reports',
  'delivery.manage': 'Manage deliveries & routes',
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

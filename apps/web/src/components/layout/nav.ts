import { ROLES, type RoleId } from '@/auth/roles';
import {
  Activity, BarChart3, BellRing, ClipboardPen, CloudRain, FileText, Globe2, LayoutDashboard, PackageCheck, RefreshCcw, Route, Scale, Settings,
  ShieldCheck, UserCog, Users, type LucideIcon,
} from 'lucide-react';

export interface NavItem { to: string; label: string; short: string; icon: LucideIcon; description: string; group: string }

export const NAV_ITEMS: NavItem[] = [
  { to: '/dashboard', label: 'Overview', short: 'Overview', icon: LayoutDashboard, description: 'Operations command centre', group: 'Command' },
  { to: '/dashboard/map', label: 'Geographic Intelligence', short: 'Map', icon: Globe2, description: 'Layers for risk, weather, floods, roads and fleet', group: 'Command' },
  { to: '/dashboard/environment', label: 'Weather & Hydrology', short: 'Environment', icon: CloudRain, description: 'Weather, river levels, flood risk and infrastructure', group: 'Command' },
  { to: '/dashboard/alerts', label: 'Emergency Alerts', short: 'Alerts', icon: BellRing, description: 'Shortages, floods, closures, delays and comms', group: 'Command' },
  { to: '/dashboard/population', label: 'Population Intelligence', short: 'Population', icon: Users, description: 'Demographic-aware requirement modelling', group: 'Planning' },
  { to: '/dashboard/prediction', label: 'Shortage Prediction', short: 'Prediction', icon: Activity, description: '3/7/14-day outlook, depletion forecasts and risk', group: 'Planning' },
  { to: '/dashboard/allocation', label: 'Resource Allocation', short: 'Allocation', icon: PackageCheck, description: 'Approve or reject recommendations', group: 'Planning' },
  { to: '/dashboard/routes', label: 'Routes & Fleet', short: 'Routes', icon: Route, description: 'Route optimisation, deliveries and fleet telemetry', group: 'Planning' },
  { to: '/dashboard/field', label: 'Field Reporting', short: 'Field', icon: ClipboardPen, description: 'Submit inventory, population, damage and flood reports', group: 'Field' },
  { to: '/dashboard/verification', label: 'Verification Centre', short: 'Verification', icon: ShieldCheck, description: 'Verify-or-act field reports', group: 'Field' },
  { to: '/dashboard/analytics', label: 'Impact Analytics', short: 'Analytics', icon: BarChart3, description: 'Reach, efficiency, fleet, weather and unmet needs', group: 'Insights & control' },
  { to: '/dashboard/governance', label: 'Governance & Audit', short: 'Governance', icon: Scale, description: 'Decisions, approvals, verification history, audit trail', group: 'Insights & control' },
  { to: '/dashboard/reports', label: 'Reports', short: 'Reports', icon: FileText, description: 'Previews and CSV exports', group: 'Insights & control' },
  { to: '/dashboard/operators', label: 'Operators & Access', short: 'Operators', icon: UserCog, description: 'Demo operators, roles, zones and access', group: 'Insights & control' },
  { to: '/dashboard/sync', label: 'Offline & Sync', short: 'Sync', icon: RefreshCcw, description: 'Connectivity, sync queue and conflicts', group: 'Insights & control' },
  { to: '/dashboard/settings', label: 'Settings', short: 'Settings', icon: Settings, description: 'Thresholds, model and demo controls', group: 'Insights & control' },
];

/** Navigation for a role: ordered, grouped and relabelled from the central role config. */
export function navForRole(roleId: RoleId): NavItem[] {
  return ROLES[roleId].nav.flatMap((n) => {
    const base = NAV_ITEMS.find((i) => i.to === (n.key ? `/dashboard/${n.key}` : '/dashboard'));
    return base ? [{ ...base, label: n.label ?? base.label, short: n.short ?? n.label ?? base.short, group: n.group }] : [];
  });
}

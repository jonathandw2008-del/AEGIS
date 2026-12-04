import { lazy, Suspense } from 'react';
import { Route, Routes } from 'react-router-dom';
import { MotionConfig } from 'framer-motion';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { Toaster, PageSkeleton } from '@/components/common';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import NotFound from '@/pages/NotFound';
import { RouteGuard } from '@/components/auth/RouteGuard';

const Landing = lazy(() => import('@/pages/Landing/LandingPage'));
const Access = lazy(() => import('@/pages/Access/AccessPage'));
const AccessCallback = lazy(() => import('@/pages/Access/AccessCallback'));
const Overview = lazy(() => import('@/pages/Dashboard/OverviewPage'));
const MapPage = lazy(() => import('@/pages/Map/MapPage'));
const Population = lazy(() => import('@/pages/Population/PopulationPage'));
const Prediction = lazy(() => import('@/pages/Prediction/PredictionPage'));
const Allocation = lazy(() => import('@/pages/Allocation/AllocationPage'));
const RoutesPage = lazy(() => import('@/pages/Routes/RoutesPage'));
const Verification = lazy(() => import('@/pages/Verification/VerificationPage'));
const Analytics = lazy(() => import('@/pages/Analytics/AnalyticsPage'));
const Reports = lazy(() => import('@/pages/Reports/ReportsPage'));
const Settings = lazy(() => import('@/pages/Settings/SettingsPage'));
const Environment = lazy(() => import('@/pages/Environment/EnvironmentPage'));
const Alerts = lazy(() => import('@/pages/Alerts/AlertsPage'));
const FieldPage = lazy(() => import('@/pages/Field/FieldPage'));
const Governance = lazy(() => import('@/pages/Governance/GovernancePage'));
const SyncPage = lazy(() => import('@/pages/Sync/SyncPage'));
const Operators = lazy(() => import('@/pages/Operators/OperatorsPage'));

export default function App() {
  const reduce = useReducedMotion();
  return (
    <MotionConfig reducedMotion={reduce ? 'always' : 'never'}>
      <Suspense fallback={<div className="min-h-dvh bg-canvas"><PageSkeleton /></div>}>
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/access" element={<Access />} />
          <Route path="/access/callback" element={<AccessCallback />} />
          <Route path="/dashboard" element={<DashboardLayout />}>
            <Route index element={<Overview />} />
            <Route path="map" element={<RouteGuard k="map"><MapPage /></RouteGuard>} />
            <Route path="population" element={<RouteGuard k="population"><Population /></RouteGuard>} />
            <Route path="prediction" element={<RouteGuard k="prediction"><Prediction /></RouteGuard>} />
            <Route path="allocation" element={<RouteGuard k="allocation"><Allocation /></RouteGuard>} />
            <Route path="routes" element={<RouteGuard k="routes"><RoutesPage /></RouteGuard>} />
            <Route path="verification" element={<RouteGuard k="verification"><Verification /></RouteGuard>} />
            <Route path="analytics" element={<RouteGuard k="analytics"><Analytics /></RouteGuard>} />
            <Route path="reports" element={<RouteGuard k="reports"><Reports /></RouteGuard>} />
            <Route path="settings" element={<RouteGuard k="settings"><Settings /></RouteGuard>} />
            <Route path="environment" element={<RouteGuard k="environment"><Environment /></RouteGuard>} />
            <Route path="alerts" element={<RouteGuard k="alerts"><Alerts /></RouteGuard>} />
            <Route path="field" element={<RouteGuard k="field"><FieldPage /></RouteGuard>} />
            <Route path="governance" element={<RouteGuard k="governance"><Governance /></RouteGuard>} />
            <Route path="sync" element={<RouteGuard k="sync"><SyncPage /></RouteGuard>} />
            <Route path="operators" element={<RouteGuard k="operators"><Operators /></RouteGuard>} />
            <Route path="*" element={<NotFound inDashboard />} />
          </Route>
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
      <Toaster />
    </MotionConfig>
  );
}

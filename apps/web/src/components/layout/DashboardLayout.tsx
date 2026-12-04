import { useEffect, useState } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { useAppStore } from '@/store/useAppStore';
import { Sidebar } from './Sidebar';
import { Topbar } from './Topbar';
import { PageSkeleton } from '@/components/common';
import { useConnectivity } from '@/hooks/useConnectivity';
import { useAlertTracker, useModel } from '@/hooks/useModel';
import { OfflineBanner } from './OfflineBanner';
import { useServerSession } from '@/hooks/useServerSession';

export function DashboardLayout() {
  const session = useAppStore((s) => s.session);
  const hydrated = useAppStore((s) => s.hydrated);
  const location = useLocation();
  const [drawer, setDrawer] = useState(false);
  useConnectivity();
  useServerSession();

  useEffect(() => { setDrawer(false); window.scrollTo(0, 0); }, [location.pathname]);

  // Wait for the IndexedDB cache to load before applying the auth guard.
  if (!hydrated) return <div className="min-h-dvh bg-canvas"><PageSkeleton /></div>;
  if (!session) return <Navigate to={`/access?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;

  return (
    <div className="min-h-dvh bg-canvas">
      <aside className="fixed inset-y-0 left-0 z-[750] hidden w-[var(--sidebar-width)] border-r border-line lg:block">
        <Sidebar />
      </aside>

      <AnimatePresence>
        {drawer && (
          <>
            <motion.div className="fixed inset-0 z-[980] bg-canvas/70 backdrop-blur-sm lg:hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setDrawer(false)} />
            <motion.aside
              className="fixed inset-y-0 left-0 z-[990] w-[min(300px,85vw)] border-r border-line shadow-elevated lg:hidden"
              initial={{ x: '-100%' }} animate={{ x: 0 }} exit={{ x: '-100%' }}
              transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
            >
              <Sidebar mobile onNavigate={() => setDrawer(false)} onClose={() => setDrawer(false)} />
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      <div className="lg:pl-[var(--sidebar-width)]">
        <Topbar onMenu={() => setDrawer(true)} />
        <OfflineBanner />
        <AlertTracker />
        <main className="px-[var(--space-page)] pb-16 pt-6">
          <motion.div key={location.pathname} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}>
            <Outlet />
          </motion.div>
        </main>
      </div>
    </div>
  );
}

function AlertTracker() {
  const { alerts } = useModel();
  useAlertTracker(alerts.map((a) => a.id));
  return null;
}

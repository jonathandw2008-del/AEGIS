import type { ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { X } from 'lucide-react';
import { IconButton } from './Button';
import { cn } from '@/utils/cn';

/** Detail panel: slides in from the right as an overlay on small screens, inline on xl. */
export function SidePanel({ open, onClose, title, subtitle, children, actions, className, overlay }: { open: boolean; onClose: () => void; title: ReactNode; subtitle?: ReactNode; children: ReactNode; actions?: ReactNode; className?: string; overlay?: boolean }) {
  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div className={cn('fixed inset-0 z-[900] bg-canvas/60 backdrop-blur-[2px]', !overlay && 'xl:hidden')} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
          <motion.aside
            initial={{ x: 40, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: 40, opacity: 0 }}
            transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
            className={cn(
              'fixed inset-y-0 right-0 z-[950] flex w-full max-w-md flex-col border-l border-line-strong bg-card shadow-elevated',
              !overlay && 'xl:sticky xl:top-[calc(var(--topbar-height)+1rem)] xl:z-auto xl:max-h-[calc(100dvh-var(--topbar-height)-2rem)] xl:w-auto xl:max-w-none xl:rounded-lg xl:border xl:border-line',
              className,
            )}
          >
            <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
              <div className="min-w-0">
                <h3 className="truncate text-base font-semibold text-fg">{title}</h3>
                {subtitle && <div className="mt-0.5 text-xs text-fg-subtle">{subtitle}</div>}
              </div>
              <IconButton label="Close panel" onClick={onClose}><X className="size-4" /></IconButton>
            </div>
            <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
            {actions && <div className="flex flex-wrap gap-2 border-t border-line px-5 py-3">{actions}</div>}
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}

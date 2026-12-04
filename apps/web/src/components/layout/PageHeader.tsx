import type { ReactNode } from 'react';
import { DemoTag } from '@/components/common';

export function PageHeader({ title, description, actions, eyebrow, demo = true }: { title: string; description?: ReactNode; actions?: ReactNode; eyebrow?: string; demo?: boolean }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <div className="mb-2 flex items-center gap-2">
          {eyebrow && <span className="eyebrow text-brand">{eyebrow}</span>}
          {demo && <DemoTag>Simulated data</DemoTag>}
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-fg sm:text-[28px]">{title}</h1>
        {description && <p className="mt-1.5 max-w-3xl text-sm text-fg-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

import type { ReactNode } from 'react';
import { DemoTag, SourceTag } from '@/components/common';
import type { DataSource } from '@/types';
import { SERVER_MODE } from '@/services/api';

/**
 * Page title block. Browser demo mode keeps the "Simulated data" tag. In server mode the tag is replaced by the page's
 * real provenance: DATABASE (PostgreSQL records) plus MODELLED where the page shows rule-based model output, unless a
 * page passes its own `provenance` list (e.g. LIVE when it shows fetched feeds).
 */
export function PageHeader({ title, description, actions, eyebrow, demo = true, provenance }: { title: string; description?: ReactNode; actions?: ReactNode; eyebrow?: string; demo?: boolean; provenance?: DataSource[] }) {
  const tags: DataSource[] = provenance ?? (demo ? ['DATABASE', 'MODELLED'] : ['DATABASE']);
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <div className="mb-2 flex items-center gap-2">
          {eyebrow && <span className="eyebrow text-brand">{eyebrow}</span>}
          {SERVER_MODE ? <span className="flex items-center gap-1" data-testid="page-provenance">{tags.map((t) => <SourceTag key={t} source={t} />)}</span>
            : demo && <DemoTag>Simulated data</DemoTag>}
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-fg sm:text-[28px]">{title}</h1>
        {description && <p className="mt-1.5 max-w-3xl text-sm text-fg-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

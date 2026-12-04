import type { ReactNode } from 'react';
import { cn } from '@/utils/cn';

export function SectionHeading({ eyebrow, title, description, align = 'left', className }: { eyebrow?: string; title: ReactNode; description?: ReactNode; align?: 'left' | 'center'; className?: string }) {
  return (
    <div className={cn('max-w-3xl', align === 'center' && 'mx-auto text-center', className)}>
      {eyebrow && (
        <div className={cn('mb-4 inline-flex items-center gap-2 rounded-full border border-brand/25 bg-brand/[0.06] px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-brand-bright')}>
          <span className="size-1.5 rounded-full bg-brand" />
          {eyebrow}
        </div>
      )}
      <h2 className="text-3xl font-bold leading-[1.1] tracking-tight text-fg sm:text-4xl lg:text-5xl">{title}</h2>
      {description && <p className="mt-4 text-base leading-relaxed text-fg-muted sm:text-lg">{description}</p>}
    </div>
  );
}

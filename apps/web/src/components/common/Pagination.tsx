import { ChevronLeft, ChevronRight } from 'lucide-react';
import { IconButton } from './Button';
import { cn } from '@/utils/cn';

export function Pagination({ page, pages, total, pageSize, onChange }: { page: number; pages: number; total: number; pageSize: number; onChange: (p: number) => void }) {
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  const nums = Array.from({ length: pages }, (_, i) => i + 1).filter((n) => n === 1 || n === pages || Math.abs(n - page) <= 1);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3 text-xs text-fg-subtle">
      <span className="tabular-nums">Showing {from}–{to} of {total}</span>
      <div className="flex items-center gap-1">
        <IconButton label="Previous page" disabled={page <= 1} onClick={() => onChange(page - 1)} className="size-8 disabled:opacity-30">
          <ChevronLeft className="size-4" />
        </IconButton>
        {nums.map((n, i) => (
          <span key={n} className="flex items-center">
            {i > 0 && nums[i - 1] !== n - 1 && <span className="px-1">…</span>}
            <button
              type="button"
              onClick={() => onChange(n)}
              aria-current={n === page ? 'page' : undefined}
              className={cn('grid size-8 place-items-center rounded-md font-semibold tabular-nums transition-colors', n === page ? 'bg-brand/15 text-brand' : 'hover:bg-elevated hover:text-fg')}
            >
              {n}
            </button>
          </span>
        ))}
        <IconButton label="Next page" disabled={page >= pages} onClick={() => onChange(page + 1)} className="size-8 disabled:opacity-30">
          <ChevronRight className="size-4" />
        </IconButton>
      </div>
    </div>
  );
}

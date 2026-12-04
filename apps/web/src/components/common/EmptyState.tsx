import type { ReactNode } from 'react';
import { Inbox } from 'lucide-react';

export function EmptyState({ title, description, icon, action }: { title: string; description?: string; icon?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
      <div className="grid size-11 place-items-center rounded-full bg-elevated text-fg-subtle ring-1 ring-line">{icon ?? <Inbox className="size-5" />}</div>
      <p className="mt-1 text-sm font-semibold text-fg">{title}</p>
      {description && <p className="max-w-xs text-xs text-fg-subtle">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

import { cn } from '@/utils/cn';
export const Skeleton = ({ className }: { className?: string }) => <div className={cn('skeleton h-4 w-full', className)} />;
export function PageSkeleton() {
  return (
    <div className="space-y-4 p-6">
      <Skeleton className="h-8 w-64" />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-28" />)}</div>
      <Skeleton className="h-80" />
    </div>
  );
}

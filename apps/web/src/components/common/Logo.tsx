import { cn } from '@/utils/cn';

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cn('size-8', className)} aria-hidden>
      <path d="M16 3.5 26.5 7.7v7.6c0 6.7-4.4 11.6-10.5 13.4C9.9 26.9 5.5 22 5.5 15.3V7.7L16 3.5Z" fill="var(--color-brand)" fillOpacity=".1" stroke="var(--color-brand)" strokeWidth="1.6" />
      <path d="M11 20.5 16 9.5l5 11M12.9 16.5h6.2" fill="none" stroke="var(--color-brand-bright)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Logo({ className, compact }: { className?: string; compact?: boolean }) {
  return (
    <span className={cn('flex items-center gap-2.5', className)}>
      <LogoMark />
      {!compact && (
        <span className="leading-none">
          <span className="block text-[15px] font-extrabold tracking-[0.22em] text-fg">AEGIS</span>
          <span className="mt-1 hidden whitespace-nowrap text-[9px] font-medium tracking-[0.14em] text-fg-subtle uppercase sm:block">Anticipate · Allocate · Protect</span>
        </span>
      )}
    </span>
  );
}

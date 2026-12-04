import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Link, type LinkProps } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { cn } from '@/utils/cn';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'success';
type Size = 'sm' | 'md' | 'lg';

const base =
  'inline-flex items-center justify-center gap-2 font-semibold whitespace-nowrap rounded-md transition-all duration-200 ease-out-expo disabled:opacity-45 disabled:pointer-events-none select-none';
const variants: Record<Variant, string> = {
  primary: 'bg-brand text-canvas hover:bg-brand-bright shadow-[0_8px_24px_-10px_var(--color-brand)] hover:shadow-glow active:scale-[0.98]',
  secondary: 'bg-elevated text-fg ring-1 ring-line-strong hover:ring-brand/50 hover:text-brand-bright active:scale-[0.98]',
  ghost: 'text-fg-muted hover:text-fg hover:bg-elevated',
  danger: 'bg-critical/12 text-critical ring-1 ring-critical/30 hover:bg-critical/20',
  success: 'bg-success/12 text-success ring-1 ring-success/30 hover:bg-success/20',
};
const sizes: Record<Size, string> = { sm: 'h-8 px-3 text-xs', md: 'h-10 px-4 text-sm', lg: 'h-12 px-6 text-[15px]' };

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  icon?: ReactNode;
  iconRight?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', loading, icon, iconRight, className, children, type = 'button', ...rest },
  ref,
) {
  return (
    <button ref={ref} type={type} className={cn(base, variants[variant], sizes[size], className)} disabled={loading || rest.disabled} {...rest}>
      {loading ? <Loader2 className="size-4 animate-spin" /> : icon}
      {children}
      {iconRight}
    </button>
  );
});

export function LinkButton({ variant = 'primary', size = 'md', icon, iconRight, className, children, ...rest }: LinkProps & { variant?: Variant; size?: Size; icon?: ReactNode; iconRight?: ReactNode }) {
  return (
    <Link className={cn(base, variants[variant], sizes[size], className)} {...rest}>
      {icon}
      {children}
      {iconRight}
    </Link>
  );
}

export const IconButton = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean; badge?: number }>(
  function IconButton({ label, active, badge, className, children, type = 'button', ...rest }, ref) {
    return (
      <button
        ref={ref}
        type={type}
        aria-label={label}
        title={label}
        className={cn(
          'relative grid size-9 place-items-center rounded-md text-fg-muted transition-colors hover:bg-elevated hover:text-fg',
          active && 'bg-elevated text-brand',
          className,
        )}
        {...rest}
      >
        {children}
        {!!badge && (
          <span className="absolute -right-0.5 -top-0.5 grid min-w-4 h-4 place-items-center rounded-full bg-brand px-1 text-[10px] font-bold text-canvas">{badge > 9 ? '9+' : badge}</span>
        )}
      </button>
    );
  },
);

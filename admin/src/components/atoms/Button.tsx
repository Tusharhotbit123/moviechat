import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { LoaderCircle } from 'lucide-react';
import { cx } from '@/utils';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md';
  loading?: boolean;
  icon?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button({
  children,
  className,
  variant = 'secondary',
  size = 'md',
  loading,
  icon,
  disabled,
  ...props
}: ButtonProps, ref) {
  return (
    <button
      className={cx(
        'button inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-admin border font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-admin-accent disabled:cursor-not-allowed disabled:opacity-50',
        size === 'sm' ? 'min-h-8 px-3 text-xs' : 'min-h-10 px-4 text-sm',
        variant === 'primary' && 'border-transparent bg-admin-accent text-white hover:bg-[#ff825e]',
        variant === 'secondary' && 'border-admin-border bg-admin-raised text-admin-secondary hover:bg-admin-hover hover:text-admin-primary',
        variant === 'ghost' && 'border-transparent bg-transparent text-admin-secondary hover:bg-admin-hover hover:text-admin-primary',
        variant === 'danger' && 'border-[#552b29] bg-[#2c1515] text-[#ffaaa2]',
        className,
      )}
      ref={ref}
      disabled={disabled || loading}
      {...props}
    >
      {loading ? <LoaderCircle className="spin" aria-hidden /> : icon}
      {children}
    </button>
  );
});

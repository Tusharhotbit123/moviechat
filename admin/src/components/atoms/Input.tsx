import { forwardRef, type InputHTMLAttributes } from 'react';
import { cx } from '@/utils';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...props }, ref) => (
    <input
      ref={ref}
      className={cx(
        'input h-10 w-full min-w-0 rounded-admin border border-admin-border bg-admin-input px-3 text-admin-primary outline-none placeholder:text-admin-muted hover:border-[#3a4250] focus:border-admin-accent focus:ring-3 focus:ring-admin-accent/10',
        className,
      )}
      {...props}
    />
  ),
);
Input.displayName = 'Input';

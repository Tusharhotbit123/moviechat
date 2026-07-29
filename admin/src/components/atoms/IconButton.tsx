import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cx } from '@/utils';

export function IconButton({
  children,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { children: ReactNode }) {
  return (
    <button className={cx(
      'icon-button inline-grid size-9 shrink-0 place-items-center rounded-admin border border-admin-border bg-admin-raised text-admin-secondary transition-colors hover:bg-admin-hover hover:text-admin-primary focus-visible:outline-2 focus-visible:outline-admin-accent disabled:cursor-not-allowed disabled:opacity-50',
      className,
    )} {...props}>
      {children}
    </button>
  );
}

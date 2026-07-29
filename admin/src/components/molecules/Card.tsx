import type { ReactNode } from 'react';
import { cx } from '@/utils';

export function Card({
  title,
  subtitle,
  actions,
  children,
  footer,
  className,
}: {
  title?: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  return (
    <section className={cx('card min-w-0 overflow-hidden rounded-admin-lg border border-[#1d222c] bg-admin-card shadow-sm', className)}>
      {(title || subtitle || actions) && (
        <header className="card__header flex min-h-16 items-center justify-between gap-4 border-b border-[#1d222c] px-5 py-4">
          <div className="min-width-0">
            {title && <h2>{title}</h2>}
            {subtitle && <p>{subtitle}</p>}
          </div>
          {actions && <div className="card__actions flex shrink-0 items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className="card__body min-w-0">{children}</div>
      {footer && <footer className="card__footer border-t border-[#1d222c] px-5 py-3">{footer}</footer>}
    </section>
  );
}

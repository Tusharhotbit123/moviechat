import type { ReactNode } from 'react';
import { Database, TriangleAlert } from 'lucide-react';

export function EmptyState({
  title,
  description,
  error,
  action,
}: {
  title?: string;
  description?: string;
  error?: string;
  action?: ReactNode;
}) {
  const Icon = error ? TriangleAlert : Database;

  return (
    <div className="empty-state flex min-h-56 flex-col items-center justify-center p-8 text-center text-admin-muted" role={error ? 'alert' : 'status'}>
      <span className="empty-state__icon grid size-12 place-items-center rounded-admin-lg bg-admin-raised text-admin-secondary"><Icon aria-hidden /></span>
      <h3 className="mt-4 mb-1 font-display text-sm font-semibold text-admin-secondary">{error ? 'Could not load data' : title ?? 'Nothing here yet'}</h3>
      <p className="m-0 max-w-lg text-xs leading-relaxed">{error ?? description}</p>
      {action}
    </div>
  );
}

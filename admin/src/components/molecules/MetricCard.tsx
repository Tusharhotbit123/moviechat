import type { ReactNode } from 'react';

export function MetricCard({ icon, label, value, detail, tone = 'default' }: {
  icon: ReactNode;
  label: string;
  value: ReactNode;
  detail: string;
  tone?: 'default' | 'danger';
}) {
  return (
    <article className={`metric-card metric-card--${tone} flex min-h-30 min-w-0 items-center gap-4 rounded-admin-lg border border-[#1d222c] bg-admin-card p-5`}>
      <span className="metric-card__icon grid size-10 shrink-0 place-items-center rounded-admin bg-[#201b38] text-admin-info">{icon}</span>
      <div className="grid min-w-0">
        <span className="text-xs text-admin-muted">{label}</span>
        <strong className="my-0.5 font-display text-xl font-bold break-words">{value}</strong>
        <small className="text-xs text-admin-muted">{detail}</small>
      </div>
    </article>
  );
}

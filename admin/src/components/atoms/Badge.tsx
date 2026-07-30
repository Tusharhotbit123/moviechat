export function Badge({
  children,
  tone = 'neutral',
}: {
  children: React.ReactNode;
  tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'info';
}) {
  const tones = {
    neutral: 'border-admin-border bg-admin-raised text-admin-secondary',
    success: 'border-[#254936] bg-[#10251a] text-admin-success',
    warning: 'border-[#4b3b20] bg-[#291f0f] text-admin-warning',
    danger: 'border-[#522b29] bg-[#2c1515] text-admin-danger',
    info: 'border-[#3c3565] bg-[#201b38] text-admin-info',
  };

  return (
    <span
      className={`badge inline-flex min-h-6 w-fit max-w-full items-center gap-1.5 whitespace-normal rounded-full border px-2 py-0.5 text-[.625rem] font-semibold capitalize ${tones[tone]}`}
    >
      {children}
    </span>
  );
}

export function StatusBadge({ value }: { value: string }) {
  const normalized = value.toLowerCase();
  const tone = ['completed', 'ready'].includes(normalized)
    ? 'success'
    : ['failed', 'cancelled'].includes(normalized)
      ? 'danger'
      : ['waiting', 'pending', 'delayed', 'skipped'].includes(normalized)
        ? 'warning'
        : ['active', 'running', 'processing', 'paused'].includes(normalized)
          ? 'info'
          : 'neutral';

  return (
    <Badge tone={tone}>
      <i className="size-1.5 rounded-full bg-current" aria-hidden />
      {normalized}
    </Badge>
  );
}

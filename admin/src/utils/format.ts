export const formatDate = (value?: string): string =>
  value
    ? new Intl.DateTimeFormat('en', {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(new Date(value))
    : '—';

export const formatDuration = (milliseconds?: number | null): string => {
  if (milliseconds === undefined || milliseconds === null) return '—';
  if (milliseconds < 1000) return `${milliseconds} ms`;
  const seconds = Math.round(milliseconds / 1000);

  return seconds < 60
    ? `${seconds}s`
    : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
};

export const cx = (...values: Array<string | false | null | undefined>): string =>
  values.filter(Boolean).join(' ');

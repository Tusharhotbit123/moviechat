import { useCallback, useEffect, useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { api, type IngestionJob } from '@/api';
import { IconButton, Skeleton, StatusBadge } from '@/components/atoms';
import { Card, EmptyState } from '@/components/molecules';
import { DataTable, type Column } from '@/components/organisms';
import { formatDate, formatDuration } from '@/utils';

export function HistoryPage() {
  const [jobs, setJobs] = useState<IngestionJob[]>();
  const [error, setError] = useState('');
  const load = useCallback(
    () =>
      api
        .ingestionHistory()
        .then(setJobs)
        .catch((reason: Error) => setError(reason.message)),
    [],
  );

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 4000);

    return () => clearInterval(timer);
  }, [load]);
  const columns = useMemo<Column<IngestionJob>[]>(
    () => [
      {
        key: 'run',
        header: 'Run',
        sticky: true,
        sortValue: (job) => job.payload?.fileName ?? job.id,
        cell: (job) => (
          <div className="cell-stack">
            <b title={job.payload?.fileName}>
              {job.payload?.fileName ?? 'Movie manifest'}
            </b>
            <span>#{job.id.slice(0, 8)}</span>
          </div>
        ),
      },
      {
        key: 'status',
        header: 'Status',
        sortValue: (job) => job.status,
        cell: (job) => <StatusBadge value={job.status} />,
      },
      {
        key: 'started',
        header: 'Started',
        sortValue: (job) => job.startedAt ?? job.createdAt,
        cell: (job) => formatDate(job.startedAt ?? job.createdAt),
      },
      {
        key: 'movies',
        header: 'Movies',
        sortValue: (job) => job.totalDocuments,
        cell: (job) => job.totalDocuments,
      },
      {
        key: 'imported',
        header: 'Processed',
        hideBelow: 'tablet',
        cell: (job) => job.processedDocuments,
      },
      {
        key: 'failed',
        header: 'Failed',
        hideBelow: 'tablet',
        cell: (job) => job.failedDocuments,
      },
      {
        key: 'chunks',
        header: 'Chunks',
        hideBelow: 'desktop',
        cell: (job) => job.result?.totalChunks ?? '—',
      },
      {
        key: 'duration',
        header: 'Duration',
        cell: (job) => formatDuration(job.elapsedTimeMs),
      },
      {
        key: 'actions',
        header: '',
        cell: (job) => (
          <IconButton
            aria-label={`Download logs for ingestion ${job.id}`}
            title="Download logs"
            onClick={() => void api.downloadLogs(job.id)}
          >
            <Download />
          </IconButton>
        ),
      },
    ],
    [],
  );

  return (
    <Card title="Ingestion history" subtitle="All Wikipedia synchronization runs">
      {error ? (
        <EmptyState error={error} />
      ) : !jobs ? (
        <Skeleton lines={6} />
      ) : (
        <DataTable
          rows={jobs}
          columns={columns}
          rowKey={(job) => job.id}
          searchable={(job) => `${job.id} ${job.payload?.fileName ?? ''} ${job.status}`}
          selectable
          pageSize={25}
          emptyText="No ingestion runs yet."
        />
      )}
    </Card>
  );
}

import { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Database,
  FileText,
  Layers3,
  UploadCloud,
} from 'lucide-react';
import { api, type IngestionJob, type Overview } from '@/api';
import { Button, Skeleton, StatusBadge } from '@/components/atoms';
import { Card, EmptyState, MetricCard } from '@/components/molecules';
import { DataTable, type Column } from '@/components/organisms';
import type { AdminPage } from '@/types';
import { formatDate } from '@/utils';

const columns: Column<IngestionJob>[] = [
  {
    key: 'job',
    header: 'Pipeline run',
    sticky: true,
    sortValue: (job) => job.payload?.fileName ?? job.id,
    cell: (job) => (
      <div className="cell-stack">
        <b>{job.payload?.fileName ?? 'Movie manifest'}</b>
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
    key: 'progress',
    header: 'Progress',
    hideBelow: 'tablet',
    cell: (job) => `${Math.round(job.percentage)}%`,
  },
  {
    key: 'created',
    header: 'Created',
    sortValue: (job) => job.createdAt,
    cell: (job) => formatDate(job.createdAt),
  },
];

export function OverviewPage({ navigate }: { navigate: (page: AdminPage) => void }) {
  const [data, setData] = useState<Overview>();
  const [error, setError] = useState('');
  useEffect(() => {
    void api
      .overview()
      .then(setData)
      .catch((reason: Error) => setError(reason.message));
  }, []);
  if (error) return <EmptyState error={error} />;

  return (
    <div className="page-stack">
      <section className="welcome-card">
        <div>
          <span className="overline">KNOWLEDGE PIPELINE</span>
          <h2>Build better movie conversations.</h2>
          <p>
            Import, index, and monitor your knowledge base from one focused workspace.
          </p>
          <Button
            variant="primary"
            icon={<UploadCloud />}
            onClick={() => navigate('ingestion')}
          >
            Start ingestion
          </Button>
        </div>
        <div className="welcome-card__signal">
          <Database />
          <i />
          <i />
          <i />
        </div>
      </section>
      <section className="metrics-grid">
        <MetricCard
          icon={<FileText />}
          label="Documents"
          value={data?.documents ?? '—'}
          detail="Indexed knowledge sources"
        />
        <MetricCard
          icon={<Layers3 />}
          label="Vector chunks"
          value={data?.chunks ?? '—'}
          detail="Available for retrieval"
        />
        <MetricCard
          icon={<Activity />}
          label="Pipeline runs"
          value={data?.jobs ?? '—'}
          detail="All-time ingestion jobs"
        />
        <MetricCard
          tone={data?.failed ? 'danger' : 'default'}
          icon={<AlertTriangle />}
          label="Needs attention"
          value={data?.failed ?? '—'}
          detail="Failed pipeline runs"
        />
      </section>
      <Card
        title="Recent pipeline activity"
        subtitle="Latest ingestion and indexing runs"
        actions={
          <Button
            variant="ghost"
            size="sm"
            icon={<ArrowUpRight />}
            onClick={() => navigate('history')}
          >
            View history
          </Button>
        }
      >
        {!data ? (
          <Skeleton lines={4} />
        ) : data.recent.length ? (
          <DataTable rows={data.recent} columns={columns} rowKey={(job) => job.id} />
        ) : (
          <EmptyState description="No pipeline jobs yet." />
        )}
      </Card>
    </div>
  );
}

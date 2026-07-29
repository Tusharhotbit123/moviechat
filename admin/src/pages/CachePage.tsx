import { useEffect, useMemo, useState } from 'react';
import { Activity, FileText, HardDrive } from 'lucide-react';
import { api, type CacheStatus } from '@/api';
import { Skeleton } from '@/components/atoms';
import { Card, EmptyState, MetricCard } from '@/components/molecules';
import { DataTable, type Column } from '@/components/organisms';
import { formatDate } from '@/utils';

type Revision = CacheStatus['revisions'][number];
export function CachePage() {
  const [data, setData] = useState<CacheStatus>();
  const [error, setError] = useState('');
  useEffect(() => { void api.cacheStatus().then(setData).catch((reason: Error) => setError(reason.message)); }, []);
  const columns = useMemo<Column<Revision>[]>(() => [
    { key: 'title', header: 'Article', sticky: true, sortValue: (row) => row.title, cell: (row) => <b title={row.title} className="truncate">{row.title}</b> },
    { key: 'page', header: 'Page ID', cell: (row) => row.pageId ?? '—' },
    { key: 'revision', header: 'Revision ID', cell: (row) => <code>{row.revisionId ?? '—'}</code> },
    { key: 'updated', header: 'Last ingested', sortValue: (row) => row.updatedAt, cell: (row) => formatDate(row.updatedAt) },
  ], []);
  if (error) return <EmptyState error={error} />;
  if (!data) return <Skeleton lines={6} />;

  return <div className="page-stack"><section className="metrics-grid metrics-grid--three"><MetricCard icon={<FileText />} label="Articles" value={data.articles} detail="Persisted source pages" /><MetricCard icon={<HardDrive />} label="Cached responses" value={data.cachedPages} detail="Valid MediaWiki entries" /><MetricCard icon={<Activity />} label="Last ingestion" value={data.lastIngestionAt ? formatDate(data.lastIngestionAt) : 'Never'} detail="Most recent completed run" /></section><Card title="Latest article revisions" subtitle="Source freshness and revision identifiers"><DataTable rows={data.revisions} columns={columns} rowKey={(row) => row.id} searchable={(row) => row.title} pageSize={25} /></Card></div>;
}

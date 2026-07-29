import { useEffect, useMemo, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { api, type Document } from '@/api';
import { IconButton, Skeleton, StatusBadge } from '@/components/atoms';
import { Card, EmptyState } from '@/components/molecules';
import { DataTable, type Column } from '@/components/organisms';
import { formatDate } from '@/utils';

export function DocumentsPage() {
  const [documents, setDocuments] = useState<Document[]>();
  const [error, setError] = useState('');
  useEffect(() => { void api.documents().then(setDocuments).catch((reason: Error) => setError(reason.message)); }, []);
  const columns = useMemo<Column<Document>[]>(() => [
    { key: 'document', header: 'Document', sticky: true, sortValue: (row) => row.title, cell: (row) => <div className="cell-stack"><b className="truncate" title={row.title}>{row.title}</b><span className="truncate" title={row.sourceUri}>{row.sourceUri}</span></div> },
    { key: 'status', header: 'Status', sortValue: (row) => row.status, cell: (row) => <StatusBadge value={row.status} /> },
    { key: 'source', header: 'Source', cell: (row) => row.sourceType.toUpperCase() },
    { key: 'chunks', header: 'Chunks', sortValue: (row) => row._count.chunks, cell: (row) => row._count.chunks },
    { key: 'created', header: 'Created', hideBelow: 'tablet', sortValue: (row) => row.createdAt, cell: (row) => formatDate(row.createdAt) },
    { key: 'open', header: '', cell: (row) => <IconButton aria-label={`Open source for ${row.title}`} onClick={() => window.open(row.sourceUri, '_blank', 'noopener')}><ExternalLink /></IconButton> },
  ], []);

  return <Card title="Knowledge documents" subtitle="Indexed sources available to conversational retrieval">{error ? <EmptyState error={error} /> : !documents ? <Skeleton lines={8} /> : <DataTable rows={documents} columns={columns} rowKey={(row) => row.id} searchable={(row) => `${row.title} ${row.sourceType} ${row.status}`} selectable pageSize={25} />}</Card>;
}

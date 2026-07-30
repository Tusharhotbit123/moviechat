import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Download,
  Eye,
  Pause,
  Play,
  RefreshCw,
  Terminal,
  Trash2,
  TriangleAlert,
  UploadCloud,
  X,
} from 'lucide-react';
import {
  decodeUtf8Csv,
  isAcceptedCsvFile,
  ManifestValidationError,
  MAX_CSV_BYTES,
  parseMovieManifest,
  type MovieManifestRow,
} from '@moviechat/csv-manifest';
import {
  api,
  type IngestionJob,
  type IngestionJobLog,
  type IngestionSnapshot,
} from '@/api';
import { Button, StatusBadge } from '@/components/atoms';
import { Card, ConfirmDialog, EmptyState } from '@/components/molecules';
import { DataTable, type Column } from '@/components/organisms';
import { formatDate, formatDuration } from '@/utils';

type Confirmation =
  | { kind: 'start' }
  | { kind: 'cancel'; job: IngestionJob }
  | { kind: 'delete'; job: IngestionJob };

const activeStatuses = new Set(['PENDING', 'RUNNING', 'PAUSED']);
const terminalStatuses = new Set(['COMPLETED', 'FAILED', 'CANCELLED']);

const previewColumns: Column<MovieManifestRow>[] = [
  {
    key: 'title',
    header: 'Title',
    sticky: true,
    cell: (row) => <b>{row.title}</b>,
  },
  { key: 'year', header: 'Year', cell: (row) => row.year },
  { key: 'imdb', header: 'IMDb ID', cell: (row) => row.imdbId ?? '—' },
  {
    key: 'valid',
    header: 'Validation',
    cell: () => (
      <span className="valid">
        <Check />
        Valid
      </span>
    ),
  },
];

const logLabel = (entry: IngestionJobLog): string =>
  `${formatDate(entry.createdAt)}  [${entry.level}]${entry.document ? ` [${entry.document}]` : ''} ${entry.message}`;

export function IngestionPage() {
  const [jobs, setJobs] = useState<IngestionJob[]>([]);
  const [selectedId, setSelectedId] = useState<string>();
  const [detail, setDetail] = useState<IngestionJob>();
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState<MovieManifestRow[]>([]);
  const [error, setError] = useState('');
  const [initialLoading, setInitialLoading] = useState(true);
  const [busyAction, setBusyAction] = useState('');
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const logRef = useRef<HTMLDivElement>(null);

  const refresh = useCallback(
    async (jobId?: string) => {
      const latestJobs = await api.ingestionJobs();
      setJobs(latestJobs);
      const nextId =
        jobId ??
        selectedId ??
        latestJobs.find((job) => activeStatuses.has(job.status))?.id ??
        latestJobs[0]?.id;
      if (nextId) {
        const selected = await api.ingestionJob(nextId).catch(() => undefined);
        if (selected) {
          setSelectedId(nextId);
          setDetail(selected);
        } else {
          setSelectedId(undefined);
          setDetail(undefined);
        }
      } else {
        setSelectedId(undefined);
        setDetail(undefined);
      }
    },
    [selectedId],
  );

  useEffect(() => {
    void refresh()
      .catch((reason: Error) => setError(reason.message))
      .finally(() => setInitialLoading(false));
  }, []);

  useEffect(() => {
    const hasActiveJob =
      jobs.some((job) => activeStatuses.has(job.status)) ||
      Boolean(detail && activeStatuses.has(detail.status));
    if (!hasActiveJob) return;
    const timer = window.setInterval(() => void refresh().catch(() => undefined), 2000);

    return () => clearInterval(timer);
  }, [detail, jobs, refresh]);

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [detail?.logs]);

  const choose = async (selected?: File) => {
    if (!selected) return;
    try {
      if (!isAcceptedCsvFile({ name: selected.name, type: selected.type }))
        throw new Error('File must have a .csv extension and a supported CSV MIME type.');
      if (selected.size > MAX_CSV_BYTES)
        throw new Error(
          `CSV exceeds the ${MAX_CSV_BYTES / 1024 / 1024} MB upload limit.`,
        );
      const csv = decodeUtf8Csv(await selected.arrayBuffer());
      setPreview(parseMovieManifest(csv));
      setFile(selected);
      setError('');
    } catch (reason) {
      setFile(undefined);
      setPreview([]);
      setError(
        reason instanceof ManifestValidationError || reason instanceof Error
          ? reason.message
          : 'Invalid CSV',
      );
    }
  };

  const start = async () => {
    if (!file) return;
    setBusyAction('start');
    setError('');
    try {
      const created = await api.startIngestion(file, {});
      setFile(undefined);
      setPreview([]);
      setConfirmation(undefined);
      await refresh(created.id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Upload failed');
    } finally {
      setBusyAction('');
    }
  };

  const runAction = async (name: string, action: () => Promise<IngestionJob>) => {
    setBusyAction(name);
    setError('');
    try {
      const updated = await action();
      setDetail(updated);
      setJobs((current) => current.map((job) => (job.id === updated.id ? updated : job)));
      await refresh(updated.id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Action failed');
    } finally {
      setBusyAction('');
    }
  };

  const confirmDestructiveAction = async () => {
    if (!confirmation || confirmation.kind === 'start') return;
    const { job } = confirmation;
    if (confirmation.kind === 'cancel') {
      setConfirmation(undefined);
      await runAction(`cancel-${job.id}`, () => api.cancelIngestion(job.id));

      return;
    }
    setBusyAction(`delete-${job.id}`);
    setError('');
    try {
      await api.deleteIngestion(job.id);
      setConfirmation(undefined);
      setJobs((current) => current.filter(({ id }) => id !== job.id));
      setDetail(undefined);
      setSelectedId(undefined);
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Delete failed');
    } finally {
      setBusyAction('');
    }
  };

  const selectJob = async (job: IngestionJob) => {
    setSelectedId(job.id);
    setDetail(job);
    try {
      setDetail(await api.ingestionJob(job.id));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to load job');
    }
  };

  const jobColumns: Column<IngestionJob>[] = [
    {
      key: 'status',
      header: 'Status',
      sortValue: (job) => job.status,
      cell: (job) => <StatusBadge value={job.status} />,
    },
    {
      key: 'progress',
      header: 'Progress',
      sortValue: (job) => job.percentage,
      cell: (job) => (
        <div className="job-progress">
          <progress max={100} value={job.percentage} />
          <span>{Math.round(job.percentage)}%</span>
        </div>
      ),
    },
    {
      key: 'document',
      header: 'Current document',
      sticky: true,
      cell: (job) => (
        <div className="cell-stack">
          <b>{job.currentDocument ?? job.payload?.fileName ?? 'Movie manifest'}</b>
          <span>{job.currentStage ?? '—'}</span>
        </div>
      ),
    },
    {
      key: 'processed',
      header: 'Processed / Total',
      sortValue: (job) => job.processedDocuments,
      cell: (job) =>
        `${job.processedDocuments.toLocaleString()} / ${job.totalDocuments.toLocaleString()}`,
    },
    {
      key: 'failed',
      header: 'Failed',
      sortValue: (job) => job.failedDocuments,
      cell: (job) => job.failedDocuments.toLocaleString(),
    },
    {
      key: 'elapsed',
      header: 'Elapsed',
      hideBelow: 'tablet',
      cell: (job) => formatDuration(job.elapsedTimeMs),
    },
    {
      key: 'eta',
      header: 'ETA',
      hideBelow: 'tablet',
      cell: (job) => formatDuration(job.etaMs),
    },
    {
      key: 'started',
      header: 'Started',
      hideBelow: 'desktop',
      sortValue: (job) => job.startedAt ?? job.createdAt,
      cell: (job) => formatDate(job.startedAt ?? job.createdAt),
    },
    {
      key: 'finished',
      header: 'Finished',
      hideBelow: 'desktop',
      cell: (job) => formatDate(job.finishedAt ?? undefined),
    },
    {
      key: 'actions',
      header: 'Actions',
      cell: (job) => (
        <Button size="sm" icon={<Eye />} onClick={() => void selectJob(job)}>
          View
        </Button>
      ),
    },
  ];

  const snapshot = detail?.result;
  const movieColumns: Column<IngestionSnapshot['movies'][number]>[] = [
    {
      key: 'movie',
      header: 'Movie',
      sticky: true,
      cell: (row) => (
        <div className="cell-stack">
          <b>{row.movie}</b>
          <span>{row.year}</span>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      cell: (row) => <StatusBadge value={row.stage} />,
    },
    { key: 'chunks', header: 'Chunks', cell: (row) => row.chunks ?? '—' },
    {
      key: 'time',
      header: 'Time',
      cell: (row) => formatDuration(row.durationMs),
    },
    {
      key: 'reason',
      header: 'Failure reason',
      cell: (row) => <span className="wrap-text">{row.reason ?? '—'}</span>,
    },
  ];

  const hasActiveJob = jobs.some((job) => activeStatuses.has(job.status));

  return (
    <div className="page-stack">
      <div className="section-heading">
        <div>
          <span className="overline">KNOWLEDGE OPERATIONS</span>
          <h2>ETL job management</h2>
        </div>
        <Button
          icon={<RefreshCw />}
          loading={busyAction === 'refresh'}
          onClick={() => {
            setBusyAction('refresh');
            void refresh().finally(() => setBusyAction(''));
          }}
        >
          Refresh
        </Button>
      </div>

      <div className="split-grid split-grid--form">
        <Card title="Start ingestion" subtitle="CSV · UTF-8 · title and year required">
          <label className="dropzone">
            <input
              type="file"
              accept=".csv,text/csv"
              disabled={hasActiveJob}
              onChange={(event) => void choose(event.target.files?.[0])}
            />
            <span>
              <UploadCloud />
            </span>
            <b>{file?.name ?? 'Drop a CSV here or browse'}</b>
            <p>
              {hasActiveJob
                ? 'Finish or cancel the active ingestion before starting another.'
                : file
                  ? `${(file.size / 1024).toFixed(1)} KB · ${preview.length} validated rows`
                  : `Maximum ${MAX_CSV_BYTES / 1024 / 1024} MB`}
            </p>
          </label>
          <div className="button-row">
            {file && (
              <Button
                variant="ghost"
                icon={<X />}
                onClick={() => {
                  setFile(undefined);
                  setPreview([]);
                }}
              >
                Remove file
              </Button>
            )}
            <Button
              variant="primary"
              disabled={!preview.length || hasActiveJob}
              icon={<UploadCloud />}
              onClick={() => setConfirmation({ kind: 'start' })}
            >
              Ingest {preview.length || ''} movies
            </Button>
          </div>
        </Card>
        <Card title="Safe controls" subtitle="Cooperative worker lifecycle">
          <ul className="check-list">
            <li>
              <Check />
              Progress and logs persist in PostgreSQL
            </li>
            <li>
              <Check />
              Pause and cancel take effect after the current document
            </li>
            <li>
              <Check />
              Indexed knowledge survives cancellation and history deletion
            </li>
          </ul>
        </Card>
      </div>

      {preview.length > 0 && (
        <Card
          title="Validated preview"
          subtitle={`Showing ${Math.min(50, preview.length)} of ${preview.length} rows`}
        >
          <DataTable
            rows={preview.slice(0, 50)}
            columns={previewColumns}
            rowKey={(row) => `${row.title}-${row.year}`}
          />
        </Card>
      )}

      <Card
        title="Ingestion jobs"
        subtitle="Live progress and complete execution history"
      >
        {initialLoading ? (
          <div className="etl-loading" role="status">
            Loading ingestion jobs…
          </div>
        ) : (
          <DataTable
            rows={jobs}
            columns={jobColumns}
            rowKey={(job) => job.id}
            searchable={(job) =>
              `${job.id} ${job.status} ${job.payload?.fileName ?? ''} ${job.currentDocument ?? ''}`
            }
            pageSize={15}
            emptyText="No ingestion jobs have been created."
          />
        )}
      </Card>

      {detail ? (
        <>
          <Card
            title={`Job #${detail.id.slice(0, 8)}`}
            subtitle={
              detail.currentDocument ?? detail.payload?.fileName ?? 'Movie manifest'
            }
            actions={<StatusBadge value={detail.status} />}
          >
            <div className="run-summary">
              {[
                ['Processed', `${detail.processedDocuments} / ${detail.totalDocuments}`],
                ['Failed', detail.failedDocuments],
                ['Stage', detail.currentStage ?? '—'],
                ['Elapsed', formatDuration(detail.elapsedTimeMs)],
                ['ETA', formatDuration(detail.etaMs)],
              ].map(([label, value]) => (
                <div key={label}>
                  <span>{label}</span>
                  <strong>{value}</strong>
                </div>
              ))}
            </div>
            <div className="progress-row">
              <progress max={100} value={detail.percentage} />
              <span>{Math.round(detail.percentage)}%</span>
            </div>
            <div className="button-row">
              {detail.status === 'RUNNING' && (
                <Button
                  icon={<Pause />}
                  loading={busyAction === `pause-${detail.id}`}
                  onClick={() =>
                    void runAction(`pause-${detail.id}`, () =>
                      api.pauseIngestion(detail.id),
                    )
                  }
                >
                  Pause
                </Button>
              )}
              {detail.status === 'PAUSED' && !detail.cancelRequested && (
                <Button
                  icon={<Play />}
                  loading={busyAction === `resume-${detail.id}`}
                  onClick={() =>
                    void runAction(`resume-${detail.id}`, () =>
                      api.resumeIngestion(detail.id),
                    )
                  }
                >
                  Resume
                </Button>
              )}
              {activeStatuses.has(detail.status) && (
                <Button
                  variant="danger"
                  icon={<X />}
                  disabled={detail.cancelRequested}
                  onClick={() => setConfirmation({ kind: 'cancel', job: detail })}
                >
                  {detail.cancelRequested ? 'Cancellation requested' : 'Cancel'}
                </Button>
              )}
              <Button
                icon={<Download />}
                onClick={() =>
                  void api
                    .downloadLogs(detail.id)
                    .catch((reason: Error) => setError(reason.message))
                }
              >
                Download logs
              </Button>
              {terminalStatuses.has(detail.status) && (
                <Button
                  variant="danger"
                  icon={<Trash2 />}
                  onClick={() => setConfirmation({ kind: 'delete', job: detail })}
                >
                  Delete job
                </Button>
              )}
            </div>
            {detail.error && (
              <div className="alert alert--danger">
                <TriangleAlert />
                {detail.error}
              </div>
            )}
          </Card>

          <div className="split-grid">
            <Card
              title="Per-movie status"
              subtitle={`${snapshot?.movies?.length ?? 0} observed records`}
            >
              {snapshot?.movies?.length ? (
                <DataTable
                  rows={snapshot.movies}
                  columns={movieColumns}
                  rowKey={(row) => `${row.index}-${row.movie}`}
                  pageSize={20}
                />
              ) : (
                <EmptyState description="Document results will appear when processing begins." />
              )}
            </Card>
            <Card title="Structured job logs" actions={<Terminal />}>
              <div className="terminal" ref={logRef} role="log" aria-live="polite">
                {detail.logs?.length ? (
                  detail.logs.map((entry) => (
                    <code
                      key={entry.id}
                      className={`terminal__line terminal__line--${entry.level.toLowerCase()}`}
                    >
                      {logLabel(entry)}
                    </code>
                  ))
                ) : (
                  <span>Waiting for worker output…</span>
                )}
              </div>
            </Card>
          </div>
        </>
      ) : (
        !initialLoading && (
          <EmptyState description="Select an ingestion job to inspect its progress and logs." />
        )
      )}

      {error && (
        <div className="alert alert--danger" role="alert">
          <TriangleAlert />
          {error}
        </div>
      )}

      <ConfirmDialog
        open={confirmation?.kind === 'start'}
        title="Start Wikipedia ingestion?"
        description={`${preview.length} movies will be queued for processing.`}
        busy={busyAction === 'start'}
        onCancel={() => setConfirmation(undefined)}
        onConfirm={() => void start()}
      />
      <ConfirmDialog
        open={confirmation?.kind === 'cancel'}
        title="Cancel ingestion?"
        description="This will stop the ingestion after the current document finishes processing. Already indexed knowledge will remain."
        busy={busyAction.startsWith('cancel-')}
        onCancel={() => setConfirmation(undefined)}
        onConfirm={() => void confirmDestructiveAction()}
      />
      <ConfirmDialog
        open={confirmation?.kind === 'delete'}
        title="Delete ingestion job?"
        description="This removes the ingestion job history and logs only. Existing indexed knowledge will NOT be deleted."
        busy={busyAction.startsWith('delete-')}
        onCancel={() => setConfirmation(undefined)}
        onConfirm={() => void confirmDestructiveAction()}
      />
    </div>
  );
}

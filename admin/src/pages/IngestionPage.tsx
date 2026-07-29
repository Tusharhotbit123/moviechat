import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Download,
  Pause,
  Play,
  RotateCcw,
  Terminal,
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
import { api, type IngestionSnapshot, type Job } from '@/api';
import { Button, StatusBadge } from '@/components/atoms';
import { Card, ConfirmDialog, EmptyState } from '@/components/molecules';
import { DataTable, type Column } from '@/components/organisms';
import { formatDuration } from '@/utils';

type PreviewRow = MovieManifestRow;

const previewColumns: Column<PreviewRow>[] = [
  { key: 'title', header: 'Title', sticky: true, cell: (row) => <b>{row.title}</b> },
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

export function IngestionPage() {
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState<PreviewRow[]>([]);
  const [job, setJob] = useState<Job>();
  const [logs, setLogs] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);
  const refresh = useCallback(async () => {
    const jobs = await api.ingestionHistory();
    setJob((current) =>
      current
        ? (jobs.find(({ id }) => id === current.id) ?? current)
        : jobs.find(({ status }) =>
            ['WAITING', 'ACTIVE', 'PAUSED', 'DELAYED'].includes(status),
          ),
    );
  }, []);
  useEffect(() => {
    void refresh().catch((reason: Error) => setError(reason.message));
  }, [refresh]);
  useEffect(() => {
    if (
      !job ||
      !['WAITING', 'ACTIVE', 'PAUSED', 'DELAYED'].includes(job.status)
    )
      return;
    const poll = async () => {
      const [jobs, output] = await Promise.all([
        api.ingestionHistory(),
        api.jobLogs(job.id),
      ]);
      setJob(jobs.find(({ id }) => id === job.id) ?? job);
      setLogs(output.logs);
    };
    void poll().catch((reason: Error) => setError(reason.message));
    const timer = window.setInterval(() => void poll().catch(() => undefined), 1500);

    return () => clearInterval(timer);
  }, [job?.id, job?.status]);
  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [logs]);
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

  const submit = async () => {
    if (!file) return;
    setConfirm(false);
    setLoading(true);
    setError('');
    try {
      setJob(await api.importCsv(file, {}));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Upload failed');
    } finally {
      setLoading(false);
    }
  };
  const rawSnapshot = job?.result;
  const snapshot: IngestionSnapshot = {
    total: Number(rawSnapshot?.total ?? preview.length),
    completed: Number(rawSnapshot?.completed ?? 0),
    imported: Number(rawSnapshot?.imported ?? 0),
    failed: Number(rawSnapshot?.failed ?? 0),
    skipped: Number(rawSnapshot?.skipped ?? 0),
    ...(typeof rawSnapshot?.currentMovie === 'string' ||
    rawSnapshot?.currentMovie === null
      ? { currentMovie: rawSnapshot.currentMovie }
      : {}),
    ...(rawSnapshot?.currentStage
      ? { currentStage: rawSnapshot.currentStage }
      : {}),
    ...(typeof rawSnapshot?.totalChunks === 'number'
      ? { totalChunks: rawSnapshot.totalChunks }
      : {}),
    ...(typeof rawSnapshot?.totalEmbeddings === 'number'
      ? { totalEmbeddings: rawSnapshot.totalEmbeddings }
      : {}),
    ...(typeof rawSnapshot?.elapsedMs === 'number'
      ? { elapsedMs: rawSnapshot.elapsedMs }
      : {}),
    ...(typeof rawSnapshot?.estimatedRemainingMs === 'number' ||
    rawSnapshot?.estimatedRemainingMs === null
      ? { estimatedRemainingMs: rawSnapshot.estimatedRemainingMs }
      : {}),
    movies: Array.isArray(rawSnapshot?.movies) ? rawSnapshot.movies : [],
  };
  const percent = snapshot.total
    ? Math.round((snapshot.completed / snapshot.total) * 100)
    : 0;
  const active = Boolean(
    job && ['WAITING', 'ACTIVE', 'PAUSED', 'DELAYED'].includes(job.status),
  );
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
    { key: 'status', header: 'Status', cell: (row) => <StatusBadge value={row.stage} /> },
    { key: 'chunks', header: 'Chunks', cell: (row) => row.chunks ?? '—' },
    { key: 'time', header: 'Time', cell: (row) => formatDuration(row.durationMs) },
    {
      key: 'reason',
      header: 'Failure reason',
      cell: (row) => <span className="wrap-text">{row.reason ?? '—'}</span>,
    },
  ];

  if (job)
    return (
      <div className="page-stack">
        <Card
          title={
            active
              ? 'Ingestion in progress'
              : job.status === 'COMPLETED'
                ? 'Ingestion completed'
                : 'Ingestion run'
          }
          subtitle={`Run #${job.id.slice(0, 8)} · ${snapshot.currentMovie ?? job.payload?.fileName ?? 'Movie manifest'}`}
          actions={<StatusBadge value={job.status} />}
        >
          <div className="run-summary">
            {[
              ['Total', snapshot.total],
              ['Completed', snapshot.completed],
              ['Imported', snapshot.imported],
              ['Failed', snapshot.failed],
              ['Remaining', formatDuration(snapshot.estimatedRemainingMs)],
            ].map(([label, value]) => (
              <div key={label}>
                <span>{label}</span>
                <strong>{value}</strong>
              </div>
            ))}
          </div>
          <div className="progress-row">
            <progress max={100} value={percent} />
            <span>{percent}%</span>
          </div>
          <div className="button-row">
            {job.status === 'ACTIVE' && (
              <Button
                icon={<Pause />}
                onClick={() =>
                  void api.pauseJob(job.id).then(refresh).catch((reason: Error) =>
                    setError(reason.message),
                  )
                }
              >
                Pause
              </Button>
            )}
            {job.status === 'PAUSED' && (
              <Button
                icon={<Play />}
                onClick={() =>
                  void api.resumeJob(job.id).then(refresh).catch((reason: Error) =>
                    setError(reason.message),
                  )
                }
              >
                Resume
              </Button>
            )}
            {job.status === 'FAILED' && (
              <Button
                icon={<RotateCcw />}
                onClick={() =>
                  void api.retry(job.id).then(refresh).catch((reason: Error) =>
                    setError(reason.message),
                  )
                }
              >
                Retry
              </Button>
            )}
            <Button
              icon={<Download />}
              onClick={() =>
                void api.downloadLogs(job.id).catch((reason: Error) =>
                  setError(reason.message),
                )
              }
            >
              Download logs
            </Button>
            {!active && (
              <Button
                variant="primary"
                icon={<UploadCloud />}
                onClick={() => {
                  setJob(undefined);
                  setFile(undefined);
                  setPreview([]);
                  setLogs([]);
                }}
              >
                New ingestion
              </Button>
            )}
          </div>
        </Card>
        <div className="split-grid">
          <Card
            title="Per-movie status"
            subtitle={`${snapshot.movies.length} processed records`}
          >
            <DataTable
              rows={snapshot.movies}
              columns={movieColumns}
              rowKey={(row) => `${row.index}-${row.movie}`}
              pageSize={20}
            />
          </Card>
          <Card title="Live worker logs" actions={<Terminal />}>
            <div className="terminal" ref={logRef}>
              {logs.length ? (
                logs.map((line, index) => <code key={`${index}-${line}`}>{line}</code>)
              ) : (
                <span>Waiting for worker output…</span>
              )}
            </div>
          </Card>
        </div>
        {error && (
          <div className="alert alert--danger">
            <TriangleAlert />
            {error}
          </div>
        )}
      </div>
    );

  return (
    <div className="page-stack">
      <div className="split-grid split-grid--form">
        <Card
          title="Upload movie manifest"
          subtitle="CSV · UTF-8 · title and year required"
        >
          <label className="dropzone">
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={(event) => void choose(event.target.files?.[0])}
            />
            <span>
              <UploadCloud />
            </span>
            <b>{file?.name ?? 'Drop a CSV here or browse'}</b>
            <p>
              {file
                ? `${(file.size / 1024).toFixed(1)} KB · ${preview.length} validated rows`
                : `Maximum ${MAX_CSV_BYTES / 1024 / 1024} MB`}
            </p>
          </label>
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
          {error && (
            <div className="alert alert--danger whitespace-pre-wrap">
              <TriangleAlert />
              {error}
            </div>
          )}
          <Button
            variant="primary"
            loading={loading}
            disabled={!preview.length}
            icon={<UploadCloud />}
            onClick={() => setConfirm(true)}
          >
            Ingest {preview.length || ''} movies
          </Button>
        </Card>
        <Card title="Manifest format" subtitle="One movie per row">
          <div className="code-sample">
            <code>title,year,imdb_id</code>
            <code>Alien,1979,tt0078748</code>
            <code>Arrival,2016,tt2543164</code>
          </div>
          <ul className="check-list">
            <li>
              <Check />
              UTF-8 encoded CSV
            </li>
            <li>
              <Check />
              Valid title and four-digit year
            </li>
            <li>
              <Check />
              IMDb ID is optional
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
      {!preview.length && (
        <EmptyState
          title="Ready for your first manifest"
          description="Choose a CSV to validate it before ingestion."
        />
      )}
      <ConfirmDialog
        open={confirm}
        title="Start Wikipedia ingestion?"
        description={`${preview.length} movies will be queued for processing.`}
        busy={loading}
        onCancel={() => setConfirm(false)}
        onConfirm={() => void submit()}
      />
    </div>
  );
}

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  Download,
  Merge,
  RefreshCw,
  Replace,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import { api, type KnowledgeBaseTransfer } from '@/api';
import { Button, Skeleton, StatusBadge } from '@/components/atoms';
import { Card, ConfirmDialog, EmptyState } from '@/components/molecules';
import { formatDate } from '@/utils';

type ImportMode = 'REPLACE' | 'MERGE';
type PendingImport = { file: File; mode: ImportMode };

const formatBytes = (bytes?: number | null) => {
  if (!bytes) return '—';
  const units = ['B', 'KB', 'MB', 'GB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), 3);

  return `${(bytes / 1024 ** index).toFixed(index ? 1 : 0)} ${units[index]}`;
};

const isArchive = (file: File) => /\.(?:dump|backup)$/iu.test(file.name);

export function KnowledgeBaseMigrationPage() {
  const [jobs, setJobs] = useState<KnowledgeBaseTransfer[]>();
  const [file, setFile] = useState<File>();
  const [dragging, setDragging] = useState(false);
  const [pendingImport, setPendingImport] = useState<PendingImport>();
  const [pendingDelete, setPendingDelete] = useState<KnowledgeBaseTransfer>();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const previousStatuses = useRef(new Map<string, string>());

  const load = useCallback(async () => {
    try {
      const latest = await api.knowledgeBaseTransfers();
      for (const job of latest) {
        const previous = previousStatuses.current.get(job.id);
        if (previous && previous !== job.status) {
          if (job.status === 'COMPLETED')
            setNotice(
              job.type === 'EXPORT'
                ? 'Knowledge-base export is ready to download.'
                : 'Knowledge base imported successfully.',
            );
          if (job.status === 'FAILED')
            setError(job.error ?? 'Knowledge-base transfer failed.');
        }
        previousStatuses.current.set(job.id, job.status);
      }
      setJobs(latest);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to load transfers');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const hasActiveTransfer =
    jobs?.some((job) => job.status === 'PENDING' || job.status === 'RUNNING') ?? false;

  useEffect(() => {
    if (!hasActiveTransfer) return;
    const timer = window.setInterval(() => void load(), 2000);

    return () => window.clearInterval(timer);
  }, [hasActiveTransfer, load]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 5000);

    return () => window.clearTimeout(timer);
  }, [notice]);

  const selectFile = (selected?: File) => {
    setError('');
    if (!selected) return;
    if (!isArchive(selected)) {
      setFile(undefined);
      setError('Choose a MovieChat .dump or .backup archive.');

      return;
    }
    setFile(selected);
  };

  const startExport = async () => {
    setBusy('export');
    setError('');
    try {
      await api.exportKnowledgeBase();
      setNotice('Export queued. You can leave this page while it runs.');
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Export could not be started');
    } finally {
      setBusy('');
    }
  };

  const confirmImport = async () => {
    if (!pendingImport) return;
    setBusy('import');
    setError('');
    try {
      await api.importKnowledgeBase(pendingImport.file, pendingImport.mode);
      setFile(undefined);
      setPendingImport(undefined);
      setNotice('Import uploaded and queued.');
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Import could not be started');
    } finally {
      setBusy('');
    }
  };

  const download = async (job: KnowledgeBaseTransfer) => {
    setBusy(`download-${job.id}`);
    setError('');
    try {
      await api.downloadKnowledgeBaseExport(job);
      setNotice('Knowledge-base archive downloaded.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Download failed');
    } finally {
      setBusy('');
    }
  };

  const deleteTransfer = async () => {
    if (!pendingDelete) return;
    setBusy(`delete-${pendingDelete.id}`);
    setError('');
    try {
      await api.deleteKnowledgeBaseTransfer(pendingDelete.id);
      setPendingDelete(undefined);
      setNotice('Transfer history deleted. Knowledge-base data was not changed.');
      await load();
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : 'Transfer could not be deleted',
      );
    } finally {
      setBusy('');
    }
  };

  const active = jobs?.find((job) => ['PENDING', 'RUNNING'].includes(job.status));

  return (
    <div className="page-stack">
      {notice && (
        <div className="migration-toast migration-toast--success" role="status">
          <CheckCircle2 aria-hidden />
          {notice}
        </div>
      )}
      {error && (
        <div className="alert alert--danger" role="alert">
          {error}
        </div>
      )}

      <div className="split-grid split-grid--form">
        <Card
          title="Export knowledge base"
          subtitle="Create a portable PostgreSQL archive containing movie knowledge only"
        >
          <div className="migration-action">
            <span className="migration-action__icon">
              <Archive aria-hidden />
            </span>
            <div>
              <h3>Move local knowledge to another server</h3>
              <p>
                Includes movies, metadata, documents, chunks, vector embeddings, indexes,
                and relationships. Accounts and conversations are excluded.
              </p>
            </div>
          </div>
          <div className="button-row">
            <Button
              variant="primary"
              icon={<Download />}
              loading={busy === 'export'}
              disabled={Boolean(active)}
              onClick={() => void startExport()}
            >
              Export knowledge base
            </Button>
          </div>
        </Card>

        <Card
          title="Import knowledge base"
          subtitle="Drop a MovieChat PostgreSQL custom archive"
        >
          <div
            className={`dropzone ${dragging ? 'is-dragging' : ''}`}
            onDragEnter={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragOver={(event) => event.preventDefault()}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              selectFile(event.dataTransfer.files[0]);
            }}
          >
            <input
              type="file"
              accept=".dump,.backup,application/octet-stream"
              aria-label="Choose knowledge-base archive"
              onChange={(event) => selectFile(event.target.files?.[0])}
            />
            <span>
              <UploadCloud aria-hidden />
            </span>
            <b>{file ? file.name : 'Drop archive here or browse'}</b>
            <p>{file ? formatBytes(file.size) : '.dump or .backup · up to 2 GB'}</p>
          </div>
          <div className="button-row">
            <Button
              icon={<Merge />}
              disabled={!file || Boolean(active)}
              onClick={() => file && setPendingImport({ file, mode: 'MERGE' })}
            >
              Merge, skip duplicates
            </Button>
            <Button
              variant="danger"
              icon={<Replace />}
              disabled={!file || Boolean(active)}
              onClick={() => file && setPendingImport({ file, mode: 'REPLACE' })}
            >
              Replace existing
            </Button>
          </div>
        </Card>
      </div>

      <Card
        title="Transfer history"
        subtitle={
          hasActiveTransfer
            ? 'Live status updates every two seconds'
            : 'Updates automatically while a transfer is active'
        }
        actions={
          <Button size="sm" icon={<RefreshCw />} onClick={() => void load()}>
            Refresh
          </Button>
        }
      >
        {!jobs ? (
          <Skeleton lines={6} />
        ) : jobs.length === 0 ? (
          <EmptyState
            title="No transfers yet"
            description="Exports and imports will appear here."
          />
        ) : (
          <div className="data-table__viewport">
            <table className="migration-table">
              <thead>
                <tr>
                  <th>Transfer</th>
                  <th>Status</th>
                  <th>Progress</th>
                  <th>File</th>
                  <th>Started</th>
                  <th>Finished</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {jobs.map((job) => (
                  <tr key={job.id}>
                    <td>
                      <div className="cell-stack">
                        <b>{job.type === 'EXPORT' ? 'Export' : 'Import'}</b>
                        <span>{job.mode ?? job.currentStage ?? 'Archive'}</span>
                      </div>
                    </td>
                    <td>
                      <StatusBadge value={job.status} />
                    </td>
                    <td>
                      <div className="job-progress">
                        <progress max={100} value={job.progress}>
                          {job.progress}%
                        </progress>
                        <span>{job.progress}%</span>
                      </div>
                    </td>
                    <td>
                      <div className="cell-stack">
                        <b className="truncate" title={job.fileName}>
                          {job.fileName}
                        </b>
                        <span>{formatBytes(job.fileSize)}</span>
                      </div>
                    </td>
                    <td>{formatDate(job.startedAt ?? job.createdAt)}</td>
                    <td>{formatDate(job.finishedAt ?? undefined)}</td>
                    <td>
                      {job.downloadAvailable && (
                        <Button
                          size="sm"
                          icon={<Download />}
                          loading={busy === `download-${job.id}`}
                          onClick={() => void download(job)}
                        >
                          Download
                        </Button>
                      )}
                      {job.error && (
                        <span className="migration-error" title={job.error}>
                          Failed
                        </span>
                      )}
                      {(job.status === 'COMPLETED' || job.status === 'FAILED') && (
                        <Button
                          size="sm"
                          variant="danger"
                          icon={<Trash2 />}
                          loading={busy === `delete-${job.id}`}
                          onClick={() => setPendingDelete(job)}
                        >
                          Delete
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <ConfirmDialog
        open={Boolean(pendingImport)}
        title={
          pendingImport?.mode === 'REPLACE'
            ? 'Replace the knowledge base?'
            : 'Merge this knowledge base?'
        }
        description={
          pendingImport?.mode === 'REPLACE'
            ? 'This replaces all existing movies, documents, chunks, embeddings, and knowledge metadata. User accounts, sessions, conversations, and admin data will not be changed.'
            : 'New knowledge will be added and duplicate records will be skipped. Existing users, conversations, and indexed knowledge will remain.'
        }
        busy={busy === 'import'}
        onCancel={() => setPendingImport(undefined)}
        onConfirm={() => void confirmImport()}
      />
      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Delete this transfer record?"
        description="This removes the transfer history and its stored archive file only. Existing movies, documents, chunks, and embeddings will not be deleted."
        busy={busy === `delete-${pendingDelete?.id}`}
        onCancel={() => setPendingDelete(undefined)}
        onConfirm={() => void deleteTransfer()}
      />
    </div>
  );
}

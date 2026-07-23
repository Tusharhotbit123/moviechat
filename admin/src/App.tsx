import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  ChevronRight,
  CircleGauge,
  Clapperboard,
  Compass,
  Database,
  Download,
  ExternalLink,
  FileText,
  Film,
  History,
  HardDrive,
  Layers3,
  LogOut,
  MessageCircle,
  Pause,
  Play,
  Send,
  TerminalSquare,
  Trash2,
  RefreshCw,
  RotateCcw,
  Search,
  UploadCloud,
  X,
} from 'lucide-react';
import {
  api,
  type Document,
  type CacheStatus,
  type IngestionSnapshot,
  type Job,
  type MediaType,
  type Movie,
  type Overview,
} from './api';

type Page = 'overview' | 'ingestion' | 'history' | 'cache' | 'documents' | 'movies' | 'chat';
const labels: Record<Page, string> = {
  overview: 'Overview',
  ingestion: 'Wikipedia Movie Ingestion',
  history: 'Ingestion history',
  cache: 'Wikipedia cache',
  documents: 'Knowledge base',
  movies: 'Movie explorer',
  chat: 'Chat playground',
};
const formatDate = (value: string) =>
  new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(value),
  );

export function App() {
  const [authenticated, setAuthenticated] = useState(api.isAuthenticated());
  const initialPath = window.location.pathname;
  const [page, setPageState] = useState<Page>(
    initialPath.startsWith('/movies')
      ? 'movies'
      : initialPath.startsWith('/chat')
        ? 'chat'
        : initialPath.startsWith('/ingestion')
          ? 'ingestion'
          : initialPath.startsWith('/history')
            ? 'history'
            : initialPath.startsWith('/cache')
              ? 'cache'
        : 'overview',
  );
  const setPage = (next: Page) => {
    setPageState(next);
    const path = next === 'overview' ? '/' : `/${next}`;
    if (window.location.pathname !== path) window.history.pushState({}, '', path);
  };
  useEffect(() => {
    const navigate = () => {
      const path = window.location.pathname;
      setPageState(
        path.startsWith('/movies')
          ? 'movies'
          : path.startsWith('/chat')
            ? 'chat'
            : path.startsWith('/ingestion')
              ? 'ingestion'
              : path.startsWith('/history')
                ? 'history'
                : path.startsWith('/cache')
                  ? 'cache'
            : 'overview',
      );
    };
    window.addEventListener('popstate', navigate);

    return () => window.removeEventListener('popstate', navigate);
  }, []);
  if (!authenticated) return <Login onLogin={() => setAuthenticated(true)} />;

  return (
    <Shell
      page={page}
      setPage={setPage}
      onLogout={() => {
        api.logout();
        setAuthenticated(false);
      }}
    />
  );
}

function Login({ onLogin }: { onLogin: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    setLoading(true);
    try {
      await api.login(email, password);
      onLogin();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to sign in');
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="login-page">
      <div className="login-glow" />
      <section className="login-card">
        <div className="brand brand-large">
          <span className="brand-mark">
            <Clapperboard size={22} />
          </span>
          <span>
            MovieChat <b>Studio</b>
          </span>
        </div>
        <div className="login-copy">
          <span className="eyebrow">ADMIN CONSOLE</span>
          <h1>Welcome back.</h1>
          <p>Manage the knowledge pipeline behind every great movie conversation.</p>
        </div>
        <form onSubmit={submit}>
          <label>
            Email address
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="admin@moviechat.ai"
              required
            />
          </label>
          <label>
            Password
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              required
            />
          </label>
          {error && (
            <div className="form-error">
              <AlertTriangle size={15} />
              {error}
            </div>
          )}
          <button className="primary full" disabled={loading}>
            {loading ? <RefreshCw className="spin" size={17} /> : 'Sign in to Studio'}
            {!loading && <ChevronRight size={17} />}
          </button>
        </form>
      </section>
    </main>
  );
}

function Shell({
  page,
  setPage,
  onLogout,
}: {
  page: Page;
  setPage: (p: Page) => void;
  onLogout: () => void;
}) {
  return (
    <div className="app-shell">
      <aside>
        <div className="brand">
          <span className="brand-mark">
            <Clapperboard size={19} />
          </span>
          <span>
            MovieChat <b>Studio</b>
          </span>
        </div>
        <nav>
          <Nav
            icon={<CircleGauge />}
            label="Overview"
            active={page === 'overview'}
            onClick={() => setPage('overview')}
          />
          <Nav
            icon={<UploadCloud />}
            label="Wikipedia ingestion"
            active={page === 'ingestion'}
            onClick={() => setPage('ingestion')}
          />
          <Nav
            icon={<History />}
            label="Ingestion history"
            active={page === 'history'}
            onClick={() => setPage('history')}
          />
          <Nav
            icon={<HardDrive />}
            label="Wikipedia cache"
            active={page === 'cache'}
            onClick={() => setPage('cache')}
          />
          <Nav
            icon={<Database />}
            label="Knowledge base"
            active={page === 'documents'}
            onClick={() => setPage('documents')}
          />
          <Nav
            icon={<Compass />}
            label="Movie explorer"
            active={page === 'movies'}
            onClick={() => setPage('movies')}
          />
          <Nav
            icon={<MessageCircle />}
            label="Chat playground"
            active={page === 'chat'}
            onClick={() => setPage('chat')}
          />
        </nav>
        <div className="side-bottom">
          <div className="system-ok">
            <span />
            <div>
              <b>Systems operational</b>
              <small>Redis & workers connected</small>
            </div>
          </div>
          <button className="logout" onClick={onLogout}>
            <LogOut size={17} /> Sign out
          </button>
        </div>
      </aside>
      <main className="content">
        <header>
          <div>
            <span className="eyebrow">MOVIECHAT / {labels[page].toUpperCase()}</span>
            <h1>{labels[page]}</h1>
          </div>
          <div className="avatar">AD</div>
        </header>
        {page === 'overview' && <OverviewPage go={setPage} />}
        {page === 'ingestion' && <WikipediaIngestionPage />}
        {page === 'history' && <IngestionHistoryPage />}
        {page === 'cache' && <CacheStatusPage />}
        {page === 'documents' && <DocumentsPage />}
        {page === 'movies' && <MoviesPage />}
        {page === 'chat' && <ChatPage />}
      </main>
    </div>
  );
}

function Nav({
  icon,
  label,
  active,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button className={active ? 'nav-active' : ''} onClick={onClick}>
      {icon}
      {label}
    </button>
  );
}

function OverviewPage({ go }: { go: (p: Page) => void }) {
  const [data, setData] = useState<Overview>();
  const [error, setError] = useState('');
  useEffect(() => {
    api
      .overview()
      .then(setData)
      .catch((e: Error) => setError(e.message));
  }, []);
  if (error) return <Empty error={error} />;

  return (
    <>
      <section className="hero">
        <div>
          <span className="eyebrow">KNOWLEDGE PIPELINE</span>
          <h2>
            Turn movie data into
            <br />
            <em>better conversations.</em>
          </h2>
          <p>
            Import, embed, and monitor your movie knowledge from one focused workspace.
          </p>
          <button className="primary" onClick={() => go('ingestion')}>
            <UploadCloud size={18} />
            Ingest from Wikipedia
          </button>
        </div>
        <div className="hero-art">
          <Film size={64} />
          <div className="orbit orbit-one" />
          <div className="orbit orbit-two" />
        </div>
      </section>
      <section className="metrics">
        <Metric
          icon={<FileText />}
          value={data?.documents ?? '—'}
          label="Documents"
          detail="In knowledge base"
        />
        <Metric
          icon={<Layers3 />}
          value={data?.chunks ?? '—'}
          label="Vector chunks"
          detail="Ready for retrieval"
        />
        <Metric
          icon={<Activity />}
          value={data?.jobs ?? '—'}
          label="Pipeline runs"
          detail="All-time imports"
        />
        <Metric
          danger={Boolean(data?.failed)}
          icon={<AlertTriangle />}
          value={data?.failed ?? '—'}
          label="Needs attention"
          detail="Failed jobs"
        />
      </section>
      <section className="panel">
        <PanelHead
          title="Recent pipeline activity"
          action="View all jobs"
          onClick={() => go('history')}
        />
        {data?.recent.length ? (
          <JobTable jobs={data.recent} />
        ) : (
          <Empty text="No pipeline jobs yet. Import your first CSV to get started." />
        )}
      </section>
    </>
  );
}

function Metric({
  icon,
  value,
  label,
  detail,
  danger,
}: {
  icon: React.ReactNode;
  value: string | number;
  label: string;
  detail: string;
  danger?: boolean;
}) {
  return (
    <article className="metric">
      <div className={danger ? 'metric-icon danger' : 'metric-icon'}>{icon}</div>
      <div>
        <strong>{value}</strong>
        <b>{label}</b>
        <small>{detail}</small>
      </div>
    </article>
  );
}

function PanelHead({
  title,
  action,
  onClick,
}: {
  title: string;
  action?: string;
  onClick?: () => void;
}) {
  return (
    <div className="panel-head">
      <h3>{title}</h3>
      {action && (
        <button onClick={onClick}>
          {action}
          <ChevronRight size={16} />
        </button>
      )}
    </div>
  );
}

type CsvPreviewRow = { title: string; year: number; imdbId?: string };

function parseMovieCsv(csv: string): CsvPreviewRow[] {
  const parseLine = (line: string) => {
    const cells: string[] = [];
    let value = '';
    let quoted = false;
    for (let index = 0; index < line.length; index++) {
      const character = line[index];
      if (character === '"' && quoted && line[index + 1] === '"') {
        value += '"';
        index++;
      } else if (character === '"') quoted = !quoted;
      else if (character === ',' && !quoted) {
        cells.push(value.trim());
        value = '';
      } else value += character;
    }
    cells.push(value.trim());

    return cells;
  };
  const lines = csv.replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim());
  if (lines.length < 2) throw new Error('CSV must contain a header and at least one movie');
  const headers = parseLine(lines[0]).map((header) => header.toLowerCase());
  const titleIndex = headers.indexOf('title');
  const yearIndex = headers.indexOf('year');
  const imdbIndex = headers.indexOf('imdb_id');
  if (titleIndex < 0 || yearIndex < 0) throw new Error('Required columns are title and year');

  return lines.slice(1).map((line, index) => {
    const cells = parseLine(line);
    const title = cells[titleIndex]?.trim() ?? '';
    const year = Number(cells[yearIndex]);
    const imdbId = imdbIndex >= 0 ? cells[imdbIndex]?.trim() : undefined;
    if (!title) throw new Error(`Row ${index + 2}: title is required`);
    if (!Number.isInteger(year) || year < 1888 || year > 2200)
      throw new Error(`Row ${index + 2}: year must be valid`);
    if (imdbId && !/^tt\d{7,10}$/i.test(imdbId))
      throw new Error(`Row ${index + 2}: IMDb ID must look like tt1234567`);

    return { title, year, ...(imdbId ? { imdbId } : {}) };
  });
}

const duration = (milliseconds?: number | null) => {
  if (milliseconds === undefined || milliseconds === null) return '—';
  if (milliseconds < 1000) return `${milliseconds} ms`;
  const seconds = Math.round(milliseconds / 1000);

  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
};

const stageLabels: Record<string, string> = {
  queued: 'Queued',
  resolving: 'Resolving Wikipedia article',
  fetching: 'Fetching article',
  extracting: 'Extracting sections',
  chunking: 'Chunking',
  embedding: 'Generating embeddings',
  persisting: 'Persisting',
  completed: 'Completed',
  failed: 'Failed',
  skipped: 'Skipped',
};

function WikipediaIngestionPage() {
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState<CsvPreviewRow[]>([]);
  const [drag, setDrag] = useState(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [toast, setToast] = useState('');
  const [job, setJob] = useState<Job>();
  const [logs, setLogs] = useState<string[]>([]);
  const [progress, setProgress] = useState(0);
  const terminal = useRef<HTMLDivElement>(null);
  const choose = async (selected?: File) => {
    if (!selected) return;
    if (!selected.name.toLowerCase().endsWith('.csv')) {
      setMessage('Please choose a .csv file');

      return;
    }

    try {
      const rows = parseMovieCsv(await selected.text());
      setFile(selected);
      setPreview(rows);
      setMessage('');
    } catch (error) {
      setFile(undefined);
      setPreview([]);
      setMessage(error instanceof Error ? error.message : 'Invalid CSV');
    }
  };

  const refresh = useCallback(async () => {
    const allJobs = await api.ingestionHistory();
    const jobs = allJobs.filter((item) =>
      ['WAITING', 'ACTIVE', 'PAUSED', 'DELAYED'].includes(item.status),
    );
    setJob((current) => current
      ? allJobs.find((item) => item.id === current.id) ?? current
      : jobs[0]);
  }, []);

  useEffect(() => {
    void refresh().catch((error: Error) => setMessage(error.message));
  }, [refresh]);
  useEffect(() => {
    if (!job) return;
    const poll = async () => {
      const [jobs, output] = await Promise.all([api.ingestionHistory(), api.jobLogs(job.id)]);
      setJob(jobs.find((item) => item.id === job.id) ?? job);
      setLogs(output.logs);
      setProgress(output.progress);
    };
    void poll().catch((error: Error) => setMessage(error.message));
    const timer = setInterval(() => void poll().catch(() => undefined), 1500);

    return () => clearInterval(timer);
  }, [job?.id]);
  useEffect(() => {
    if (terminal.current) terminal.current.scrollTop = terminal.current.scrollHeight;
  }, [logs]);

  const submit = async () => {
    if (!file) return;
    if (!window.confirm(`Start Wikipedia ingestion for ${preview.length} movies?`)) return;
    setLoading(true);
    setMessage('');
    try {
      const created = await api.importCsv(file, {});
      setJob(created);
      setToast('Ingestion queued successfully');
      window.setTimeout(() => setToast(''), 3500);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Upload failed');
    } finally {
      setLoading(false);
    }
  };

  const snapshot: IngestionSnapshot = job?.result ?? {
    total: preview.length,
    completed: 0,
    imported: 0,
    failed: 0,
    skipped: 0,
    movies: [],
  };
  const active = job && ['WAITING', 'ACTIVE', 'PAUSED', 'DELAYED'].includes(job.status);
  const percent = snapshot.total ? (snapshot.completed / snapshot.total) * 100 : progress;

  return (
    <div className="ingestion-stack">
      {toast && <div className="toast success"><Check size={15} />{toast}</div>}
      {!job && (
      <div className="import-grid">
      <section className="panel import-panel">
        <PanelHead title="Upload movie manifest" />
        <div
          className={drag ? 'dropzone dragging' : 'dropzone'}
          onDragOver={(e) => {
            e.preventDefault();
            setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDrag(false);
            void choose(e.dataTransfer.files[0]);
          }}
        >
          <input
            type="file"
            accept=".csv,text/csv"
            onChange={(e) => void choose(e.target.files?.[0])}
          />
          <div className="upload-icon">
            <UploadCloud size={27} />
          </div>
          {file ? (
            <>
              <b>{file.name}</b>
              <p>{(file.size / 1024).toFixed(1)} KB · Ready to import</p>
              <button
                className="text-button"
                onClick={(e) => {
                  e.preventDefault();
                  setFile(undefined);
                  setPreview([]);
                }}
              >
                <X size={14} />
                Remove
              </button>
            </>
          ) : (
            <>
              <b>Drop your CSV here</b>
              <p>or click to browse · title, year, optional imdb_id</p>
            </>
          )}
        </div>
        {message && (
          <div className="form-error">
            <AlertTriangle size={15} />
            {message}
          </div>
        )}
        <button
          className="primary import-submit"
          disabled={!file || !preview.length || loading || Boolean(active)}
          onClick={submit}
        >
          {loading ? <RefreshCw className="spin" size={17} /> : <UploadCloud size={17} />}
          {loading ? 'Queueing ingestion…' : `Ingest ${preview.length || ''} movies`}
        </button>
      </section>
      <aside className="tips">
        <span className="eyebrow">CSV FORMAT</span>
        <h3>Prepare your data</h3>
        <p>
          Each row identifies a movie. The worker resolves its Wikipedia article, extracts
          sections and metadata, then chunks, embeds, and indexes it automatically.
        </p>
        <div className="code-preview">
          <span>title,year,imdb_id</span>
          <span>Alien,1979,tt0078748</span>
          <span>Arrival,2016,tt2543164</span>
        </div>
        <ul>
          <li>
            <Check />
            UTF-8 encoded CSV
          </li>
          <li>
            <Check />A title column
          </li>
          <li>
            <Check />A four-digit year column; IMDb ID is optional
          </li>
        </ul>
      </aside>
      </div>
      )}
      {!job && preview.length > 0 && (
        <section className="panel preview-panel">
          <PanelHead title={`Validated preview · ${preview.length} movies`} />
          <div className="table-wrap"><table><thead><tr><th>Title</th><th>Year</th><th>IMDb ID</th><th>Validation</th></tr></thead><tbody>
            {preview.slice(0, 50).map((movie, index) => <tr key={`${movie.title}-${index}`}><td>{movie.title}</td><td>{movie.year}</td><td>{movie.imdbId ?? '—'}</td><td><span className="valid-row"><Check size={12} /> Valid</span></td></tr>)}
          </tbody></table></div>
          {preview.length > 50 && <small className="preview-note">Showing the first 50 of {preview.length} validated rows.</small>}
        </section>
      )}
      {job && (
        <>
          <section className="run-hero panel">
            <div className="run-heading"><div><span className="eyebrow">RUN #{job.id.slice(0, 8)}</span><h2>{active ? 'Wikipedia ingestion in progress' : job.status === 'COMPLETED' ? 'Ingestion completed' : 'Ingestion failed'}</h2><p>{snapshot.currentMovie ?? job.payload?.fileName ?? 'Movie manifest'}</p></div><Status value={job.status} /></div>
            <div className="run-metrics">
              <div><strong>{snapshot.total}</strong><span>Total movies</span></div><div><strong>{snapshot.completed}</strong><span>Completed</span></div><div><strong>{snapshot.failed}</strong><span>Failed</span></div><div><strong>{snapshot.skipped}</strong><span>Skipped</span></div><div><strong>{duration(snapshot.estimatedRemainingMs)}</strong><span>Estimated remaining</span></div>
            </div>
            <div className="run-progress"><span style={{ width: `${Math.min(100, percent)}%` }} /><small>{percent.toFixed(1)}%</small></div>
            <div className="lifecycle">
              {['queued', 'resolving', 'fetching', 'extracting', 'chunking', 'embedding', 'persisting', 'completed'].map((stage) => <div className={snapshot.currentStage === stage ? 'stage active' : 'stage'} key={stage}><i />{stageLabels[stage]}</div>)}
            </div>
            <div className="run-actions">
              {job.status === 'ACTIVE' && <button onClick={() => void api.pauseJob(job.id).then(() => refresh())}><Pause size={14} /> Pause</button>}
              {job.status === 'PAUSED' && <button onClick={() => void api.resumeJob(job.id).then(() => refresh())}><Play size={14} /> Resume from checkpoint</button>}
              {job.status === 'FAILED' && <button onClick={() => void api.retry(job.id).then(() => refresh())}><RotateCcw size={14} /> Resume from checkpoint</button>}
              {!active && <button onClick={() => { setJob(undefined); setLogs([]); setFile(undefined); setPreview([]); }}><UploadCloud size={14} /> New ingestion</button>}
            </div>
          </section>
          {job.status === 'COMPLETED' && <section className="summary-grid">{[
            ['Movies processed', snapshot.completed], ['Imported', snapshot.imported], ['Unchanged', snapshot.skipped], ['Failed', snapshot.failed], ['Chunks', snapshot.totalChunks ?? 0], ['Embeddings', snapshot.totalEmbeddings ?? 0], ['Execution time', duration(snapshot.elapsedMs)],
          ].map(([label, value]) => <article key={label}><span>{label}</span><strong>{value}</strong></article>)}</section>}
          <div className="run-grid">
            <section className="panel movie-status-panel"><PanelHead title="Per-movie status" /><div className="table-wrap"><table><thead><tr><th>Movie</th><th>Wikipedia article</th><th>Status</th><th>Chunks</th><th>Time</th><th>Failure reason</th></tr></thead><tbody>
              {snapshot.movies.length ? snapshot.movies.map((movie) => <tr key={`${movie.index}-${movie.movie}`}><td><b>{movie.movie}</b><small className="cell-year">{movie.year}</small></td><td>{movie.sourceUrl ? <a href={movie.sourceUrl} target="_blank" rel="noreferrer">{movie.article}<ExternalLink size={11} /></a> : '—'}</td><td><Status value={stageLabels[movie.stage] ?? movie.stage} /></td><td>{movie.chunks ?? '—'}</td><td>{duration(movie.durationMs)}</td><td className="reason-cell">{movie.reason ?? '—'}</td></tr>) : <tr><td colSpan={6}>Waiting for worker checkpoint…</td></tr>}
            </tbody></table></div></section>
            <section className="panel terminal-panel"><div className="console-head"><div><TerminalSquare size={15} /><b>Live worker logs</b></div><button onClick={() => void api.downloadLogs(job.id)} title="Download logs"><Download size={15} /></button></div><div className="console-body" ref={terminal}>{logs.length ? logs.map((line, index) => <code key={`${index}-${line}`}>{line}</code>) : <code className="console-muted">Waiting for worker output…</code>}</div></section>
          </div>
        </>
      )}
    </div>
  );
}

function IngestionHistoryPage() {
  const [jobs, setJobs] = useState<Job[]>();
  const [error, setError] = useState('');
  const load = useCallback(() => api.ingestionHistory().then(setJobs).catch((value: Error) => setError(value.message)), []);
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 4000);

    return () => clearInterval(timer);
  }, [load]);

  if (error) return <Empty error={error} />;
  if (!jobs) return <div className="skeleton-list">{[1, 2, 3].map((item) => <span key={item} />)}</div>;

  return (
    <section className="panel">
      <PanelHead title="Previous Wikipedia ingestion runs" />
      {jobs.length ? <div className="table-wrap"><table><thead><tr><th>Run</th><th>Status</th><th>Started</th><th>Movies</th><th>Imported</th><th>Skipped</th><th>Failed</th><th>Chunks</th><th>Duration</th><th>Logs</th></tr></thead><tbody>
        {jobs.map((job) => <tr key={job.id}><td><div className="cell-main"><span className="file-dot"><History size={15} /></span><div><b>{job.payload?.fileName ?? 'Movie manifest'}</b><small>#{job.id.slice(0, 8)}</small></div></div></td><td><Status value={job.status} /></td><td>{formatDate(job.startedAt ?? job.createdAt)}</td><td>{job.result?.total ?? job.payload?.totalMovies ?? '—'}</td><td>{job.result?.imported ?? '—'}</td><td>{job.result?.skipped ?? '—'}</td><td>{job.result?.failed ?? '—'}</td><td>{job.result?.totalChunks ?? '—'}</td><td>{duration(job.result?.elapsedMs)}</td><td><button className="icon-button" title="Download logs" onClick={() => void api.downloadLogs(job.id)}><Download size={15} /></button></td></tr>)}
      </tbody></table></div> : <Empty text="No Wikipedia ingestion runs yet." />}
    </section>
  );
}

function CacheStatusPage() {
  const [data, setData] = useState<CacheStatus>();
  const [error, setError] = useState('');
  useEffect(() => {
    api.cacheStatus().then(setData).catch((value: Error) => setError(value.message));
  }, []);
  if (error) return <Empty error={error} />;
  if (!data) return <div className="skeleton-list">{[1, 2, 3].map((item) => <span key={item} />)}</div>;

  return (
    <div className="ingestion-stack">
      <section className="metrics cache-metrics">
        <Metric icon={<FileText />} value={data.articles} label="Wikipedia articles" detail="Persisted source pages" />
        <Metric icon={<HardDrive />} value={data.cachedPages} label="Cached API responses" detail="Valid cache entries" />
        <Metric icon={<Activity />} value={data.lastIngestionAt ? formatDate(data.lastIngestionAt) : 'Never'} label="Last ingestion" detail="Most recent completed run" />
      </section>
      <section className="panel"><PanelHead title="Latest article revisions" />
        {data.revisions.length ? <div className="table-wrap"><table><thead><tr><th>Article</th><th>Page ID</th><th>Revision ID</th><th>Last ingested</th></tr></thead><tbody>{data.revisions.map((revision) => <tr key={revision.id}><td><b>{revision.title}</b></td><td>{revision.pageId ?? '—'}</td><td><code>{revision.revisionId ?? '—'}</code></td><td>{formatDate(revision.updatedAt)}</td></tr>)}</tbody></table></div> : <Empty text="No cached Wikipedia articles yet." />}
      </section>
    </div>
  );
}

// Retained as a reusable legacy job inspector while navigation uses ingestion history.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
function JobsPage() {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [error, setError] = useState('');
  const [selectedJob, setSelectedJob] = useState<Job>();
  const [logs, setLogs] = useState<string[]>([]);
  const [progress, setProgress] = useState(0);
  const [historyCount, setHistoryCount] = useState(0);
  const load = useCallback(
    () =>
      api
        .jobs()
        .then((items) => {
          setJobs(items);
          setSelectedJob((selected) =>
            selected
              ? (items.find((job) => job.id === selected.id) ?? selected)
              : undefined,
          );
        })
        .catch((e: Error) => setError(e.message)),
    [],
  );
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 4000);

    return () => clearInterval(timer);
  }, [load]);
  useEffect(() => {
    if (!selectedJob) return;
    const loadLogs = () =>
      api
        .jobLogs(selectedJob.id)
        .then((result) => {
          setLogs(result.logs);
          setProgress(result.progress);
          setHistoryCount(result.historyCount);
        })
        .catch((e: Error) => setError(e.message));
    void loadLogs();
    const timer = setInterval(() => void loadLogs(), 2000);

    return () => clearInterval(timer);
  }, [selectedJob]);
  const retry = async (id: string) => {
    try {
      await api.retry(id);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Retry failed');
    }
  };

  const controlJob = async (job: Job) => {
    try {
      const result =
        job.status === 'PAUSED'
          ? await api.resumeJob(job.id)
          : await api.pauseJob(job.id);
      setSelectedJob((selected) =>
        selected?.id === job.id ? { ...selected, status: result.status } : selected,
      );
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update job');
    }
  };

  const deleteJob = async (job: Job) => {
    if (!window.confirm(`Delete ${job.name} and its stored logs?`)) return;
    try {
      await api.deleteJob(job.id);
      if (selectedJob?.id === job.id) setSelectedJob(undefined);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not delete job');
    }
  };

  return (
    <section className="panel">
      <PanelHead title="All pipeline jobs" />
      {error && <div className="inline-error">{error}</div>}
      {jobs.length ? (
        <JobTable
          jobs={jobs}
          retry={retry}
          deleteJob={(job) => void deleteJob(job)}
          viewLogs={(job) => {
            setLogs([]);
            setSelectedJob(job);
          }}
        />
      ) : (
        <Empty text="No jobs found." />
      )}
      {selectedJob && (
        <div className="job-console">
          <div className="console-head">
            <div>
              <TerminalSquare size={15} />
              <b>{selectedJob.name}</b>
              <small>#{selectedJob.id.slice(0, 8)}</small>
              {historyCount > 0 && (
                <small>{historyCount} earlier log entries hidden</small>
              )}
            </div>
            <div className="console-controls">
              {(selectedJob.status === 'ACTIVE' || selectedJob.status === 'PAUSED') && (
                <button
                  className="console-control"
                  onClick={() => controlJob(selectedJob)}
                >
                  {selectedJob.status === 'PAUSED' ? (
                    <Play size={13} />
                  ) : (
                    <Pause size={13} />
                  )}
                  {selectedJob.status === 'PAUSED' ? 'Resume' : 'Pause'}
                </button>
              )}
              <button onClick={() => setSelectedJob(undefined)}>
                <X size={15} />
              </button>
            </div>
          </div>
          <div className="job-progress">
            <span style={{ width: `${Math.min(100, progress)}%` }} />
            <small>{progress.toFixed(2)}%</small>
          </div>
          <div className="console-body">
            {logs.length ? (
              logs.map((line, index) => <code key={`${index}-${line}`}>{line}</code>)
            ) : (
              <code className="console-muted">Waiting for worker output…</code>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

function JobTable({
  jobs,
  retry,
  viewLogs,
  deleteJob,
}: {
  jobs: Job[];
  retry?: (id: string) => void;
  viewLogs?: (job: Job) => void;
  deleteJob?: (job: Job) => void;
}) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Job</th>
            <th>Status</th>
            <th>Queue</th>
            <th>Created</th>
            <th>Attempts</th>
            {(retry || viewLogs || deleteJob) && <th />}
          </tr>
        </thead>
        <tbody>
          {jobs.map((job) => (
            <tr key={job.id}>
              <td>
                <div className="cell-main">
                  <span className="file-dot">
                    <FileText size={15} />
                  </span>
                  <div>
                    <b>{job.name}</b>
                    <small>{job.error || `#${job.id.slice(0, 8)}`}</small>
                  </div>
                </div>
              </td>
              <td>
                <Status value={job.status} />
              </td>
              <td>{job.queue}</td>
              <td>{formatDate(job.createdAt)}</td>
              <td>{job.attempts}</td>
              {(retry || viewLogs || deleteJob) && (
                <td className="job-actions">
                  {viewLogs && (
                    <button
                      className="icon-button"
                      title="View job logs"
                      onClick={() => viewLogs(job)}
                    >
                      <TerminalSquare size={16} />
                    </button>
                  )}
                  {retry && job.status === 'FAILED' && (
                    <button
                      className="icon-button"
                      title="Retry job"
                      onClick={() => retry(job.id)}
                    >
                      <RotateCcw size={16} />
                    </button>
                  )}
                  {deleteJob && job.status !== 'ACTIVE' && job.status !== 'PAUSED' && (
                    <button
                      className="icon-button danger-button"
                      title="Delete job"
                      onClick={() => deleteJob(job)}
                    >
                      <Trash2 size={16} />
                    </button>
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Status({ value }: { value: string }) {
  return (
    <span className={`status status-${value.toLowerCase().replace(/\s+/g, '-')}`}>
      <i />
      {value.toLowerCase()}
    </span>
  );
}

function DocumentsPage() {
  const [docs, setDocs] = useState<Document[]>([]);
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    api
      .documents()
      .then(setDocs)
      .catch((e: Error) => setError(e.message));
  }, []);
  const visible = docs.filter((d) => d.title.toLowerCase().includes(query.toLowerCase()));

  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Indexed documents</h3>
        <label className="search">
          <Search size={16} />
          <input
            placeholder="Search titles…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
      </div>
      {error ? (
        <Empty error={error} />
      ) : visible.length ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Document</th>
                <th>Status</th>
                <th>Source</th>
                <th>Chunks</th>
                <th>Created</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((doc) => (
                <tr key={doc.id}>
                  <td>
                    <div className="cell-main">
                      <span className="file-dot">
                        <Film size={15} />
                      </span>
                      <div>
                        <b>{doc.title}</b>
                        <small>{doc.sourceUri}</small>
                      </div>
                    </div>
                  </td>
                  <td>
                    <Status value={doc.status} />
                  </td>
                  <td>{doc.sourceType.toUpperCase()}</td>
                  <td>{doc._count.chunks}</td>
                  <td>{formatDate(doc.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty text="No documents found." />
      )}
    </section>
  );
}

function MoviesPage() {
  const route = window.location.pathname.match(/^\/movies\/(movie|tv)\/(\d+)$/);
  const [selected, setSelected] = useState<{ type: MediaType; id: number } | null>(
    route ? { type: route[1] as MediaType, id: Number(route[2]) } : null,
  );
  const [movies, setMovies] = useState<Movie[]>([]);
  const [detail, setDetail] = useState<Movie>();
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (selected) {
      setLoading(true);
      api
        .movie(selected.type, selected.id)
        .then(setDetail)
        .catch((e: Error) => setError(e.message))
        .finally(() => setLoading(false));
    } else {
      setLoading(true);
      api
        .trending()
        .then(setMovies)
        .catch((e: Error) => setError(e.message))
        .finally(() => setLoading(false));
    }
  }, [selected]);

  const search = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!query.trim()) return;
    setLoading(true);
    setError('');
    try {
      setSelected(null);
      setMovies(await api.movieSearch(query.trim()));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Search failed');
    } finally {
      setLoading(false);
    }
  };

  const open = (movie: Movie) => {
    const type: MediaType = movie.media_type === 'tv' ? 'tv' : 'movie';
    window.history.pushState({}, '', `/movies/${type}/${movie.id}`);
    setSelected({ type, id: movie.id });
  };

  const close = () => {
    window.history.pushState({}, '', '/movies');
    setSelected(null);
    setDetail(undefined);
  };

  if (selected && detail)
    return (
      <section className="movie-detail">
        {detail.backdrop_path && (
          <img
            className="detail-backdrop"
            src={api.image(detail.backdrop_path, 'w1280')}
          />
        )}
        <div className="detail-shade" />
        <button className="back-button" onClick={close}>
          ← Back to discovery
        </button>
        <div className="detail-copy">
          <span className="eyebrow">
            {selected.type === 'tv' ? 'TV SERIES' : 'MOVIE'} · TMDB #{detail.id}
          </span>
          <h2>{detail.title ?? detail.name}</h2>
          {detail.tagline && <em>{detail.tagline}</em>}
          <div className="detail-facts">
            <span>★ {detail.vote_average?.toFixed(1) ?? '—'}</span>
            <span>
              {(detail.release_date ?? detail.first_air_date ?? '').slice(0, 4)}
            </span>
            <span>
              {detail.runtime
                ? `${detail.runtime} min`
                : detail.number_of_seasons
                  ? `${detail.number_of_seasons} seasons`
                  : ''}
            </span>
          </div>
          <p>{detail.overview || 'No overview is available for this title.'}</p>
          <div className="genre-row">
            {detail.genres?.map((genre) => (
              <span key={genre.id}>{genre.name}</span>
            ))}
          </div>
        </div>
      </section>
    );

  return (
    <>
      <form className="movie-search" onSubmit={search}>
        <Search size={18} />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search movies, shows, people…"
        />
        <button className="primary">Search</button>
      </form>
      <div className="section-title">
        <div>
          <span className="eyebrow">TMDB DISCOVERY</span>
          <h2>{query ? 'Search results' : 'Trending this week'}</h2>
        </div>
      </div>
      {error ? (
        <Empty error={error} />
      ) : loading ? (
        <Empty text="Loading titles…" />
      ) : (
        <section className="movie-grid">
          {movies.map((movie) => (
            <button
              className="movie-card"
              key={`${movie.media_type}-${movie.id}`}
              onClick={() => open(movie)}
            >
              <div className="poster-wrap">
                {movie.poster_path ? (
                  <img src={api.image(movie.poster_path)} />
                ) : (
                  <Film size={32} />
                )}
                <span>★ {movie.vote_average?.toFixed(1) ?? '—'}</span>
              </div>
              <b>{movie.title ?? movie.name}</b>
              <small>
                {(movie.release_date ?? movie.first_air_date ?? '').slice(0, 4) ||
                  'Coming soon'}{' '}
                · {movie.media_type === 'tv' ? 'Series' : 'Movie'}
              </small>
            </button>
          ))}
        </section>
      )}
    </>
  );
}

type ChatMessage = { role: 'user' | 'assistant'; content: string };
function ChatPage() {
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      role: 'assistant',
      content:
        'Hi — I’m your movie guide. Ask for a recommendation, compare two films, or explore something from the uploaded knowledge base.',
    },
  ]);
  const [input, setInput] = useState('');
  const [conversationId, setConversationId] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [status, setStatus] = useState('Ready');

  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    const prompt = input.trim();
    if (!prompt || streaming) return;
    setInput('');
    setMessages((items) => [
      ...items,
      { role: 'user', content: prompt },
      { role: 'assistant', content: '' },
    ]);
    setStreaming(true);
    try {
      let id = conversationId;
      if (!id) {
        id = (await api.createConversation(prompt.slice(0, 60))).id;
        setConversationId(id);
      }
      await api.streamChat(id, prompt, (eventName, data) => {
        if (eventName === 'status')
          setStatus(data.stage === 'retrieving' ? 'Searching knowledge…' : 'Thinking…');
        if (eventName === 'sources') setStatus('Writing answer…');
        if (eventName === 'token' && typeof data.token === 'string') {
          const token = data.token;
          setMessages((items) =>
            items.map((item, index) =>
              index === items.length - 1
                ? { ...item, content: item.content + token }
                : item,
            ),
          );
        }
        if (eventName === 'error')
          throw new Error(
            typeof data.message === 'string' ? data.message : 'Chat failed',
          );
      });
      setStatus('Ready');
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Chat failed';
      setMessages((items) =>
        items.map((item, index) =>
          index === items.length - 1 && !item.content
            ? { ...item, content: `Sorry, I couldn't respond: ${message}` }
            : item,
        ),
      );
      setStatus('Unavailable');
    } finally {
      setStreaming(false);
    }
  };

  return (
    <section className="chat-shell">
      <div className="chat-top">
        <div>
          <span className="bot-mark">
            <Clapperboard size={18} />
          </span>
          <div>
            <b>MovieChat</b>
            <small>
              <i /> {status}
            </small>
          </div>
        </div>
        <button
          className="text-button"
          onClick={() => {
            setConversationId('');
            setMessages([
              {
                role: 'assistant',
                content: 'Fresh slate. What would you like to watch?',
              },
            ]);
          }}
        >
          New chat
        </button>
      </div>
      <div className="messages">
        {messages.map((message, index) => (
          <div className={`message ${message.role}`} key={index}>
            <span>
              {message.role === 'assistant' ? <Clapperboard size={15} /> : 'AD'}
            </span>
            <p>{message.content || <i className="typing">● ● ●</i>}</p>
          </div>
        ))}
      </div>
      <form className="composer" onSubmit={send}>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about a movie…"
          maxLength={4000}
        />
        <button disabled={!input.trim() || streaming}>
          <Send size={17} />
        </button>
      </form>
      <small className="chat-note">
        Answers use your indexed movie data and may contain mistakes.
      </small>
    </section>
  );
}

function Empty({ text, error }: { text?: string; error?: string }) {
  return (
    <div className="empty">
      <Database size={28} />
      <b>{error ? 'Could not load data' : 'Nothing here yet'}</b>
      <p>{error || text}</p>
    </div>
  );
}

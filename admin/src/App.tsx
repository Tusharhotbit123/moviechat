import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  ChevronRight,
  CircleGauge,
  Clapperboard,
  Compass,
  Database,
  FileText,
  Film,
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
  type Job,
  type MediaType,
  type Movie,
  type Overview,
} from './api';

type Page = 'overview' | 'import' | 'jobs' | 'documents' | 'movies' | 'chat';
const labels: Record<Page, string> = {
  overview: 'Overview',
  import: 'Import data',
  jobs: 'Pipeline jobs',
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
            label="Import data"
            active={page === 'import'}
            onClick={() => setPage('import')}
          />
          <Nav
            icon={<Activity />}
            label="Pipeline jobs"
            active={page === 'jobs'}
            onClick={() => setPage('jobs')}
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
        {page === 'import' && <ImportPage go={setPage} />}
        {page === 'jobs' && <JobsPage />}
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
          <button className="primary" onClick={() => go('import')}>
            <UploadCloud size={18} />
            Import CSV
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
          onClick={() => go('jobs')}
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

function ImportPage({ go }: { go: (p: Page) => void }) {
  const [file, setFile] = useState<File>();
  const [drag, setDrag] = useState(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [mapping, setMapping] = useState({
    title: '',
    content: '',
    sourceUri: '',
    externalId: '',
  });
  const choose = (selected?: File) => {
    if (selected?.name.toLowerCase().endsWith('.csv')) {
      setFile(selected);
      setMessage('');
    } else if (selected) setMessage('Please choose a .csv file');
  };

  const submit = async () => {
    if (!file) return;
    setLoading(true);
    setMessage('');
    try {
      await api.importCsv(
        file,
        Object.fromEntries(Object.entries(mapping).filter(([, v]) => v)),
      );
      go('jobs');
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Upload failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="import-grid">
      <section className="panel import-panel">
        <PanelHead title="Upload a CSV file" />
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
            choose(e.dataTransfer.files[0]);
          }}
        >
          <input
            type="file"
            accept=".csv,text/csv"
            onChange={(e) => choose(e.target.files?.[0])}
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
                }}
              >
                <X size={14} />
                Remove
              </button>
            </>
          ) : (
            <>
              <b>Drop your CSV here</b>
              <p>or click to browse · CSV row count is unrestricted</p>
            </>
          )}
        </div>
        <div className="mapping">
          <div>
            <h3>Column mapping</h3>
            <p>Leave blank to auto-detect common column names.</p>
          </div>
          <div className="mapping-grid">
            {Object.entries({
              title: 'Title column',
              content: 'Content column',
              sourceUri: 'Source URL column',
              externalId: 'External ID column',
            }).map(([key, label]) => (
              <label key={key}>
                {label}
                <input
                  placeholder={key === 'content' ? 'content / overview / plot' : key}
                  value={mapping[key as keyof typeof mapping]}
                  onChange={(e) => setMapping({ ...mapping, [key]: e.target.value })}
                />
              </label>
            ))}
          </div>
        </div>
        {message && (
          <div className="form-error">
            <AlertTriangle size={15} />
            {message}
          </div>
        )}
        <button
          className="primary import-submit"
          disabled={!file || loading}
          onClick={submit}
        >
          {loading ? <RefreshCw className="spin" size={17} /> : <UploadCloud size={17} />}
          {loading ? 'Queueing import…' : 'Start import'}
        </button>
      </section>
      <aside className="tips">
        <span className="eyebrow">CSV FORMAT</span>
        <h3>Prepare your data</h3>
        <p>
          Each row becomes one knowledge document. The worker cleans, chunks, embeds, and
          indexes it automatically.
        </p>
        <div className="code-preview">
          <span>title,overview,tmdb_id</span>
          <span>Alien,"A crew encounters…",348</span>
          <span>Arrival,"A linguist works…",329865</span>
        </div>
        <ul>
          <li>
            <Check />
            UTF-8 encoded CSV
          </li>
          <li>
            <Check />A title or name column
          </li>
          <li>
            <Check />A content, overview, description, or plot column
          </li>
        </ul>
      </aside>
    </div>
  );
}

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
      if (job.status === 'PAUSED') await api.resumeJob(job.id);
      else await api.pauseJob(job.id);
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
    <span className={`status status-${value.toLowerCase()}`}>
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

const configuredApiUrl: unknown = import.meta.env.VITE_API_URL;
const API_URL =
  typeof configuredApiUrl === 'string'
    ? configuredApiUrl
    : 'http://localhost:4000/api/v1';

export type JobStatus =
  'WAITING' | 'ACTIVE' | 'PAUSED' | 'COMPLETED' | 'FAILED' | 'DELAYED';
export type Job = {
  id: string;
  name: string;
  queue: string;
  status: JobStatus;
  bullJobId?: string;
  attempts: number;
  error?: string;
  createdAt: string;
  completedAt?: string;
  startedAt?: string;
  result?: IngestionSnapshot;
  payload?: { fileName?: string; totalMovies?: number };
};
export type IngestionJobStatus =
  'PENDING' | 'RUNNING' | 'PAUSED' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
export type IngestionJobLog = {
  id: string;
  level: 'INFO' | 'WARN' | 'ERROR';
  stage?: string | null;
  document?: string | null;
  message: string;
  createdAt: string;
};
export type IngestionJob = {
  id: string;
  status: IngestionJobStatus;
  totalDocuments: number;
  processedDocuments: number;
  failedDocuments: number;
  skippedDocuments: number;
  currentDocument?: string | null;
  currentStage?: string | null;
  percentage: number;
  elapsedTimeMs: number;
  etaMs?: number | null;
  startedAt?: string | null;
  finishedAt?: string | null;
  cancelRequested: boolean;
  paused: boolean;
  error?: string | null;
  payload?: { fileName?: string; size?: number };
  result?: IngestionSnapshot | null;
  createdBy?: string | null;
  createdAt: string;
  updatedAt: string;
  logs?: IngestionJobLog[];
};
export type KnowledgeBaseTransfer = {
  id: string;
  type: 'EXPORT' | 'IMPORT';
  mode?: 'REPLACE' | 'MERGE' | null;
  status: 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED';
  progress: number;
  currentStage?: string | null;
  fileName: string;
  fileSize?: number | null;
  checksum?: string | null;
  error?: string | null;
  startedAt?: string | null;
  finishedAt?: string | null;
  createdBy?: string | null;
  createdAt: string;
  updatedAt: string;
  downloadAvailable: boolean;
};
export type MovieIngestionStatus = {
  index: number;
  total: number;
  movie: string;
  year: number;
  stage:
    | 'queued'
    | 'resolving'
    | 'fetching'
    | 'extracting'
    | 'chunking'
    | 'embedding'
    | 'persisting'
    | 'completed'
    | 'failed'
    | 'skipped';
  article?: string;
  sourceUrl?: string;
  chunks?: number;
  durationMs?: number;
  reason?: string;
};
export type IngestionSnapshot = {
  total: number;
  completed: number;
  imported: number;
  failed: number;
  skipped: number;
  currentMovie?: string | null;
  currentStage?: MovieIngestionStatus['stage'];
  totalChunks?: number;
  totalEmbeddings?: number;
  elapsedMs?: number;
  estimatedRemainingMs?: number | null;
  movies: MovieIngestionStatus[];
};
export type CacheStatus = {
  articles: number;
  cachedPages: number;
  lastIngestionAt: string | null;
  revisions: Array<{
    id: string;
    title: string;
    pageId: number | null;
    revisionId: number | null;
    updatedAt: string;
  }>;
};
export type Document = {
  id: string;
  title: string;
  sourceType: string;
  sourceUri: string;
  status: 'PENDING' | 'PROCESSING' | 'READY' | 'FAILED';
  createdAt: string;
  error?: string;
  _count: { chunks: number };
};
export type Overview = {
  documents: number;
  chunks: number;
  jobs: number;
  failed: number;
  recent: IngestionJob[];
};
export type MediaType = 'movie' | 'tv';
export type Movie = {
  id: number;
  media_type?: MediaType | 'person';
  title?: string;
  name?: string;
  overview?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  release_date?: string;
  first_air_date?: string;
  vote_average?: number;
  genres?: { id: number; name: string }[];
  runtime?: number;
  number_of_seasons?: number;
  tagline?: string;
};
export type Conversation = {
  id: string;
  title: string;
  messages: { id: string; role: 'USER' | 'ASSISTANT'; content: string }[];
};

type Envelope<T> = { success: true; data: T; meta?: { total: number } };
type AuthTokens = {
  accessToken: string;
  refreshToken: string;
  expiresIn: string;
};

const accessTokenKey = 'moviechat_admin_access_token';
const legacyTokenKey = 'moviechat_admin_token';
const refreshTokenKey = 'moviechat_admin_refresh_token';
const deviceIdKey = 'moviechat_admin_device_id';
const authExpiredEvent = 'moviechat:auth-expired';
const imageBase = 'https://image.tmdb.org/t/p';
let refreshInFlight: Promise<string> | null = null;

const clearAuth = () => {
  localStorage.removeItem(accessTokenKey);
  localStorage.removeItem(legacyTokenKey);
  localStorage.removeItem(refreshTokenKey);
};

const accessToken = () =>
  localStorage.getItem(accessTokenKey) ?? localStorage.getItem(legacyTokenKey);

const storeTokens = (tokens: AuthTokens) => {
  localStorage.setItem(accessTokenKey, tokens.accessToken);
  localStorage.setItem(refreshTokenKey, tokens.refreshToken);
  localStorage.removeItem(legacyTokenKey);
};

const decodeAccessClaims = (token: string): { exp?: number; roles?: string[] } | null => {
  try {
    const payload = token.split('.')[1];
    if (!payload) return null;
    const normalized = payload.replace(/-/g, '+').replace(/_/g, '/');

    return JSON.parse(atob(normalized)) as { exp?: number; roles?: string[] };
  } catch {
    return null;
  }
};

const hasAdminRole = (token: string): boolean =>
  decodeAccessClaims(token)?.roles?.some((role) =>
    ['ADMIN', 'SUPER_ADMIN'].includes(role),
  ) ?? false;

const rawRequest = async (
  path: string,
  options: RequestInit,
  token?: string,
): Promise<Response> => {
  const headers = new Headers(options.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (options.body && !(options.body instanceof FormData))
    headers.set('Content-Type', 'application/json');

  return fetch(`${API_URL}${path}`, { ...options, headers });
};

const rotateAccessToken = async (failedAccessToken: string): Promise<string> => {
  const currentAccessToken = accessToken();
  if (currentAccessToken && currentAccessToken !== failedAccessToken)
    return currentAccessToken;
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    const refreshToken = localStorage.getItem(refreshTokenKey);
    if (!refreshToken) throw new Error('Your session has expired. Please sign in again.');
    const response = await rawRequest('/auth/refresh', {
      method: 'POST',
      body: JSON.stringify({ refreshToken }),
    });
    const body = (await response.json().catch(() => null)) as
      Envelope<AuthTokens> | { error?: { message?: string } } | null;
    if (!response.ok || !body || !('data' in body)) {
      throw new Error(
        body && 'error' in body
          ? (body.error?.message ?? 'Session refresh failed')
          : 'Session refresh failed',
      );
    }
    storeTokens(body.data);

    return body.data.accessToken;
  })().finally(() => {
    refreshInFlight = null;
  });

  return refreshInFlight;
};

const authenticatedFetch = async (
  path: string,
  options: RequestInit = {},
): Promise<Response> => {
  let token = accessToken();
  if (!token) {
    clearAuth();
    window.dispatchEvent(new Event(authExpiredEvent));
    throw new Error('Please sign in to continue.');
  }
  let response = await rawRequest(path, options, token);
  if (response.status !== 401) return response;
  try {
    token = await rotateAccessToken(token);
    response = await rawRequest(path, options, token);
    if (response.status === 401) {
      clearAuth();
      window.dispatchEvent(new Event(authExpiredEvent));
    }

    return response;
  } catch (error) {
    clearAuth();
    window.dispatchEvent(new Event(authExpiredEvent));
    throw error;
  }
};

async function request<T>(path: string, options: RequestInit = {}): Promise<Envelope<T>> {
  const response = path.startsWith('/auth/login')
    ? await rawRequest(path, options)
    : await authenticatedFetch(path, options);
  const body = (await response.json().catch(() => null)) as {
    error?: { message?: string };
  } | null;
  if (!response.ok)
    throw new Error(body?.error?.message ?? `Request failed (${response.status})`);

  return body as Envelope<T>;
}

export const api = {
  authExpiredEvent,
  image: (path?: string | null, size = 'w500') =>
    path ? `${imageBase}/${size}${path}` : '',
  isAuthenticated: () => {
    const token = accessToken();
    if (!token || !hasAdminRole(token)) {
      clearAuth();

      return false;
    }
    const claims = decodeAccessClaims(token);
    const accessValid = typeof claims?.exp === 'number' && claims.exp * 1000 > Date.now();

    return accessValid || Boolean(localStorage.getItem(refreshTokenKey));
  },
  logout: async () => {
    try {
      if (accessToken())
        await authenticatedFetch('/auth/logout', {
          method: 'POST',
          body: JSON.stringify({ allDevices: false }),
        });
    } finally {
      clearAuth();
    }
  },
  login: async (email: string, password: string) => {
    const result = await request<{
      user: { displayName: string; roles: string[] };
      tokens: AuthTokens;
    }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email,
        password,
        deviceId:
          localStorage.getItem(deviceIdKey) ??
          (() => {
            const id = crypto.randomUUID();
            localStorage.setItem(deviceIdKey, id);

            return id;
          })(),
        deviceName: 'Admin Studio',
      }),
    });
    if (!result.data.user.roles.some((role) => ['ADMIN', 'SUPER_ADMIN'].includes(role))) {
      await rawRequest(
        '/auth/logout',
        { method: 'POST', body: JSON.stringify({ allDevices: false }) },
        result.data.tokens.accessToken,
      ).catch(() => undefined);
      throw new Error('This account does not have admin access');
    }
    storeTokens(result.data.tokens);

    return result.data.user;
  },
  overview: () => request<Overview>('/admin/overview').then((r) => r.data),
  jobs: () => request<Job[]>('/admin/jobs?limit=100').then((r) => r.data),
  documents: () => request<Document[]>('/admin/documents?limit=100').then((r) => r.data),
  startIngestion: (file: File, mapping: Record<string, string>) => {
    const data = new FormData();
    data.append('file', file);
    data.append('mapping', JSON.stringify(mapping));

    return request<IngestionJob>('/admin/etl/jobs/start', {
      method: 'POST',
      body: data,
    }).then((r) => r.data);
  },
  retry: (id: string) => request(`/admin/jobs/${id}/retry`, { method: 'POST' }),
  jobLogs: (id: string) =>
    request<{ logs: string[]; count: number; historyCount: number; progress: number }>(
      `/admin/jobs/${id}/logs`,
    ).then((r) => r.data),
  ingestionJobs: () =>
    request<IngestionJob[]>('/admin/etl/jobs?limit=100').then((r) => r.data),
  ingestionJob: (id: string) =>
    request<IngestionJob>(`/admin/etl/jobs/${id}`).then((r) => r.data),
  ingestionHistory: () =>
    request<IngestionJob[]>('/admin/etl/jobs?limit=100').then((r) => r.data),
  cacheStatus: () => request<CacheStatus>('/admin/etl/cache-status').then((r) => r.data),
  downloadLogs: async (id: string) => {
    const response = await authenticatedFetch(`/admin/jobs/${id}/logs/download`);
    if (!response.ok) throw new Error(`Log download failed (${response.status})`);
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = `wikipedia-ingestion-${id}.log`;
    link.click();
    URL.revokeObjectURL(url);
  },
  pauseIngestion: (id: string) =>
    request<IngestionJob>(`/admin/etl/jobs/${id}/pause`, {
      method: 'POST',
    }).then((r) => r.data),
  resumeIngestion: (id: string) =>
    request<IngestionJob>(`/admin/etl/jobs/${id}/resume`, {
      method: 'POST',
    }).then((r) => r.data),
  cancelIngestion: (id: string) =>
    request<IngestionJob>(`/admin/etl/jobs/${id}/cancel`, {
      method: 'POST',
    }).then((r) => r.data),
  deleteIngestion: (id: string) =>
    request<{ id: string; deleted: true }>(`/admin/etl/jobs/${id}`, {
      method: 'DELETE',
    }).then((r) => r.data),
  knowledgeBaseTransfers: () =>
    request<KnowledgeBaseTransfer[]>('/admin/knowledge-base/transfers').then(
      (r) => r.data,
    ),
  knowledgeBaseTransfer: (id: string) =>
    request<KnowledgeBaseTransfer>(`/admin/knowledge-base/transfers/${id}`).then(
      (r) => r.data,
    ),
  deleteKnowledgeBaseTransfer: (id: string) =>
    request<{ id: string; deleted: true }>(`/admin/knowledge-base/transfers/${id}`, {
      method: 'DELETE',
    }).then((r) => r.data),
  exportKnowledgeBase: () =>
    request<KnowledgeBaseTransfer>('/admin/knowledge-base/export', {
      method: 'POST',
    }).then((r) => r.data),
  importKnowledgeBase: (file: File, mode: 'REPLACE' | 'MERGE') => {
    const data = new FormData();
    data.append('file', file);
    data.append('mode', mode);

    return request<KnowledgeBaseTransfer>('/admin/knowledge-base/import', {
      method: 'POST',
      body: data,
    }).then((r) => r.data);
  },
  downloadKnowledgeBaseExport: async (job: KnowledgeBaseTransfer) => {
    const response = await authenticatedFetch(
      `/admin/knowledge-base/exports/${job.id}/download`,
    );
    if (!response.ok) throw new Error(`Export download failed (${response.status})`);
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = job.fileName;
    link.click();
    URL.revokeObjectURL(url);
  },
  movieSearch: (query: string) =>
    request<{ results: Movie[] }>(`/movies/search?q=${encodeURIComponent(query)}`).then(
      (r) => r.data.results.filter((item) => item.media_type !== 'person'),
    ),
  trending: () =>
    request<{ results: Movie[] }>('/movies/trending?window=week').then((r) =>
      r.data.results.filter((item) => item.media_type !== 'person'),
    ),
  movie: (type: MediaType, id: number) =>
    request<Movie>(`/movies/${type}/${id}`).then((r) => r.data),
  createConversation: (title = 'Movie chat') =>
    request<Conversation>('/conversations', {
      method: 'POST',
      body: JSON.stringify({ title }),
    }).then((r) => r.data),
  streamChat: async (
    conversationId: string,
    message: string,
    onEvent: (event: string, data: Record<string, unknown>) => void,
  ) => {
    const response = await authenticatedFetch(`/chat/${conversationId}/stream`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ message }),
    });
    if (!response.ok || !response.body)
      throw new Error(`Chat request failed (${response.status})`);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const blocks = buffer.split('\n\n');
      buffer = blocks.pop() ?? '';
      for (const block of blocks) {
        const event = block.match(/^event:\s*(.+)$/m)?.[1];
        const raw = block.match(/^data:\s*(.+)$/m)?.[1];
        if (event && raw) onEvent(event, JSON.parse(raw) as Record<string, unknown>);
      }
      if (done) break;
    }
  },
};

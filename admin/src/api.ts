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
  recent: Job[];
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
const tokenKey = 'moviechat_admin_token';
const imageBase = 'https://image.tmdb.org/t/p';

async function request<T>(path: string, options: RequestInit = {}): Promise<Envelope<T>> {
  const token = localStorage.getItem(tokenKey);
  const headers = new Headers(options.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (options.body && !(options.body instanceof FormData))
    headers.set('Content-Type', 'application/json');
  const response = await fetch(`${API_URL}${path}`, { ...options, headers });
  const body = (await response.json().catch(() => null)) as {
    error?: { message?: string };
  } | null;
  if (!response.ok)
    throw new Error(body?.error?.message ?? `Request failed (${response.status})`);

  return body as Envelope<T>;
}

export const api = {
  image: (path?: string | null, size = 'w500') =>
    path ? `${imageBase}/${size}${path}` : '',
  isAuthenticated: () => Boolean(localStorage.getItem(tokenKey)),
  logout: () => localStorage.removeItem(tokenKey),
  login: async (email: string, password: string) => {
    const result = await request<{
      user: { displayName: string; roles: string[] };
      tokens: { accessToken: string };
    }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email,
        password,
        deviceId: crypto.randomUUID(),
        deviceName: 'Admin Studio',
      }),
    });
    if (!result.data.user.roles.some((role) => ['ADMIN', 'SUPER_ADMIN'].includes(role)))
      throw new Error('This account does not have admin access');
    localStorage.setItem(tokenKey, result.data.tokens.accessToken);

    return result.data.user;
  },
  overview: () => request<Overview>('/admin/overview').then((r) => r.data),
  jobs: () => request<Job[]>('/admin/jobs?limit=100').then((r) => r.data),
  documents: () => request<Document[]>('/admin/documents?limit=100').then((r) => r.data),
  importCsv: (file: File, mapping: Record<string, string>) => {
    const data = new FormData();
    data.append('file', file);
    data.append('mapping', JSON.stringify(mapping));

    return request<Job>('/admin/etl/import', { method: 'POST', body: data }).then(
      (r) => r.data,
    );
  },
  retry: (id: string) => request(`/admin/jobs/${id}/retry`, { method: 'POST' }),
  jobLogs: (id: string) =>
    request<{ logs: string[]; count: number; historyCount: number; progress: number }>(
      `/admin/jobs/${id}/logs`,
    ).then((r) => r.data),
  pauseJob: (id: string) =>
    request(`/admin/jobs/${id}/pause`, { method: 'POST' }).then((r) => r.data),
  resumeJob: (id: string) =>
    request(`/admin/jobs/${id}/resume`, { method: 'POST' }).then((r) => r.data),
  deleteJob: (id: string) =>
    request<{ id: string; deleted: true }>(`/admin/jobs/${id}`, {
      method: 'DELETE',
    }).then((r) => r.data),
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
    const response = await fetch(`${API_URL}/chat/${conversationId}/stream`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${localStorage.getItem(tokenKey) ?? ''}`,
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

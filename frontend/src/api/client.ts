import { config } from "@/config";

type Envelope<T> = { success: true; data: T };
export type AuthTokens = {
  accessToken: string;
  refreshToken: string;
  expiresIn: string;
};

const ACCESS_TOKEN_KEY = "moviechat_access_token";
const LEGACY_TOKEN_KEY = "moviechat_token";
const REFRESH_TOKEN_KEY = "moviechat_refresh_token";
const DEVICE_ID_KEY = "moviechat_device_id";
export const AUTH_EXPIRED_EVENT = "moviechat:auth-expired";
let refreshInFlight: Promise<string> | null = null;

const accessToken = () =>
  localStorage.getItem(ACCESS_TOKEN_KEY) ??
  localStorage.getItem(LEGACY_TOKEN_KEY);

const rawFetch = (
  path: string,
  options: RequestInit = {},
  token?: string,
): Promise<Response> => {
  const headers = new Headers(options.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (options.body && !(options.body instanceof FormData))
    headers.set("Content-Type", "application/json");

  return fetch(`${config.apiUrl}${path}`, { ...options, headers });
};

const parseError = async (response: Response): Promise<string> => {
  const body = (await response.json().catch(() => null)) as {
    error?: { message?: string };
  } | null;

  return body?.error?.message ?? `Request failed (${response.status})`;
};

const rotateAccessToken = async (
  failedAccessToken: string,
): Promise<string> => {
  const current = accessToken();
  if (current && current !== failedAccessToken) return current;
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    const refreshToken = localStorage.getItem(REFRESH_TOKEN_KEY);
    if (!refreshToken)
      throw new Error("Your session has expired. Please sign in again.");
    const response = await rawFetch("/auth/refresh", {
      method: "POST",
      body: JSON.stringify({ refreshToken }),
    });
    if (!response.ok) throw new Error(await parseError(response));
    const body = (await response.json()) as Envelope<AuthTokens>;
    tokenStore.set(body.data);

    return body.data.accessToken;
  })().finally(() => {
    refreshInFlight = null;
  });

  return refreshInFlight;
};

const expireSession = () => {
  tokenStore.clear();
  window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT));
};

export const tokenStore = {
  has: () => Boolean(accessToken() && localStorage.getItem(REFRESH_TOKEN_KEY)),
  set: (tokens: AuthTokens) => {
    localStorage.setItem(ACCESS_TOKEN_KEY, tokens.accessToken);
    localStorage.setItem(REFRESH_TOKEN_KEY, tokens.refreshToken);
    localStorage.removeItem(LEGACY_TOKEN_KEY);
  },
  clear: () => {
    localStorage.removeItem(ACCESS_TOKEN_KEY);
    localStorage.removeItem(LEGACY_TOKEN_KEY);
    localStorage.removeItem(REFRESH_TOKEN_KEY);
  },
  accessToken,
  deviceId: () => {
    const stored = localStorage.getItem(DEVICE_ID_KEY);
    if (stored) return stored;
    const created = crypto.randomUUID();
    localStorage.setItem(DEVICE_ID_KEY, created);

    return created;
  },
};

export async function authenticatedFetch(
  path: string,
  options: RequestInit = {},
): Promise<Response> {
  let token = accessToken();
  if (!token) {
    expireSession();
    throw new Error("Please sign in to continue.");
  }

  let response = await rawFetch(path, options, token);
  if (response.status !== 401) return response;

  try {
    token = await rotateAccessToken(token);
    response = await rawFetch(path, options, token);
    if (response.status === 401) expireSession();

    return response;
  } catch (error) {
    expireSession();
    throw error;
  }
}

export async function request<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const isAuthenticationRequest =
    path === "/auth/login" || path === "/auth/register";
  const response = isAuthenticationRequest
    ? await rawFetch(path, options)
    : await authenticatedFetch(path, options);
  if (!response.ok) throw new Error(await parseError(response));
  const body = (await response.json()) as Envelope<T>;

  return body.data;
}

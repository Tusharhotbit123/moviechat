import { config } from "@/config";
const TOKEN_KEY = "moviechat_token";
export const tokenStore = {
  has: () => Boolean(localStorage.getItem(TOKEN_KEY)),
  set: (token: string) => localStorage.setItem(TOKEN_KEY, token),
  clear: () => localStorage.removeItem(TOKEN_KEY),
  headers: () => ({
    Authorization: `Bearer ${localStorage.getItem(TOKEN_KEY) ?? ""}`,
  }),
};
type Envelope<T> = { success: true; data: T };
export async function request<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  if (tokenStore.has())
    headers.set("Authorization", tokenStore.headers().Authorization);
  if (options.body) headers.set("Content-Type", "application/json");
  const response = await fetch(`${config.apiUrl}${path}`, {
    ...options,
    headers,
  });
  const body = (await response.json().catch(() => null)) as
    (Envelope<T> & { error?: { message?: string } }) | null;
  if (!response.ok)
    throw new Error(
      body?.error?.message ?? `Request failed (${response.status})`,
    );
  return body!.data;
}

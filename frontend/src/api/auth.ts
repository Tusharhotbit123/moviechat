import { request, tokenStore } from "./client";
const authenticate = async (path: string, body: object) => {
  const result = await request<{ tokens: { accessToken: string } }>(path, {
    method: "POST",
    body: JSON.stringify({
      ...body,
      deviceId: crypto.randomUUID(),
      deviceName: "MovieChat Web",
    }),
  });
  tokenStore.set(result.tokens.accessToken);
};
export const authApi = {
  authenticated: tokenStore.has,
  logout: tokenStore.clear,
  login: (email: string, password: string) =>
    authenticate("/auth/login", { email, password }),
  register: (displayName: string, email: string, password: string) =>
    authenticate("/auth/register", { displayName, email, password }),
};

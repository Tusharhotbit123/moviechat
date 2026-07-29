import { authenticatedFetch, request, tokenStore } from "./client";
import type { AuthTokens } from "./client";

const authenticate = async (path: string, body: object) => {
  const result = await request<{ tokens: AuthTokens }>(path, {
    method: "POST",
    body: JSON.stringify({
      ...body,
      deviceId: tokenStore.deviceId(),
      deviceName: "MovieChat Web",
    }),
  });
  tokenStore.set(result.tokens);
};
export const authApi = {
  authenticated: tokenStore.has,
  logout: async () => {
    try {
      if (tokenStore.accessToken())
        await authenticatedFetch("/auth/logout", {
          method: "POST",
          body: JSON.stringify({ allDevices: false }),
        });
    } finally {
      tokenStore.clear();
    }
  },
  login: (email: string, password: string) =>
    authenticate("/auth/login", { email, password }),
  register: (displayName: string, email: string, password: string) =>
    authenticate("/auth/register", { displayName, email, password }),
};

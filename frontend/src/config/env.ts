const configuredUrl: unknown = import.meta.env.VITE_API_URL;

const normalizeApiUrl = (value: unknown) => {
  const base =
    typeof value === "string" && value.trim()
      ? value.trim()
      : "http://localhost:4000/api/v1";
  const withoutTrailingSlash = base.replace(/\/+$/, "");
  return withoutTrailingSlash.endsWith("/api/v1")
    ? withoutTrailingSlash
    : `${withoutTrailingSlash}/api/v1`;
};

export const config = {
  apiUrl: normalizeApiUrl(configuredUrl),
} as const;

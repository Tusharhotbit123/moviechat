export type RetrieveRequest = Readonly<{ movie: string; year: number | null; section: string | null }>;

const TAG = /<retrieve\b([^>]*?)\/?>/iu;

export const parseRetrieveRequest = (reply: string): RetrieveRequest | null => {

  const attributes = TAG.exec(reply)?.[1] ?? '';
  const movie = /movie\s*=\s*"([^"]{1,120})"/iu.exec(attributes)?.[1]?.trim();
  const year = /year\s*=\s*"?(\d{4})"?/iu.exec(attributes)?.[1];
  const section = /section\s*=\s*"([^"]{1,60})"/iu.exec(attributes)?.[1]?.trim();
  const request = movie ? { movie, year: year ? Number(year) : null, section: section || null } : null;

  return request;

};

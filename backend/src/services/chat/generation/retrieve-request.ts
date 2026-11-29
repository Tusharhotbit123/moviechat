/**
 * The answer model's request for one movie's information, used when a
 * follow-up refers to a movie the retrieved evidence doesn't cover:
 *   <retrieve movie="Inception" year="2010"/>
 * The model decides; the pipeline validates the title against the catalog,
 * retrieves that movie and asks the model once more.
 */

export type RetrieveRequest = Readonly<{ movie: string; year: number | null }>;

const TAG = /<retrieve\b([^>]*?)\/?>/iu;

export const parseRetrieveRequest = (reply: string): RetrieveRequest | null => {
  const attributes = TAG.exec(reply)?.[1];
  if (attributes === undefined) return null;
  const movie = /movie\s*=\s*"([^"]{1,120})"/iu.exec(attributes)?.[1]?.trim();
  if (!movie) return null;
  const year = /year\s*=\s*"?(\d{4})"?/iu.exec(attributes)?.[1];

  return { movie, year: year ? Number(year) : null };
};

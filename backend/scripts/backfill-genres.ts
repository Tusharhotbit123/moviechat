/**
 * Re-derives every movie's genres from Wikipedia only, with the current parser
 * (parseGenres): the genre terms in the lead's defining sentence ("Heat is a
 * 1995 American epic crime film") followed by genre keywords anywhere in the
 * lead, read from the stored Lead chunks. Replaces movie_genres and removes
 * genres no movie uses any more. No Wikipedia access.
 *
 *   pnpm tsx scripts/backfill-genres.ts            # dry run: show what would change
 *   pnpm tsx scripts/backfill-genres.ts --apply    # write the changes
 */
import { prisma } from '../src/config/database.js';
import { parseGenres } from '../src/services/knowledge/wikipedia/wikipedia-movie.mapper.js';

const apply = process.argv.includes('--apply');
const SAMPLES = [
  'Inception',
  'The Godfather',
  'Heat',
  'Dune',
  'The Lord of the Rings: The Fellowship of the Ring',
  'Spirited Away',
  'La La Land',
  'Toy Story',
];

const documents = await prisma.knowledgeDocument.findMany({
  where: { sourceType: 'wikipedia', status: 'READY', movieId: { not: null } },
  select: {
    movieId: true,
    metadata: true,
    movie: {
      select: {
        title: true,
        releaseYear: true,
        genres: { select: { genre: { select: { name: true } } } },
      },
    },
    chunks: {
      where: { metadata: { path: ['section'], equals: 'Lead' } },
      orderBy: { chunkIndex: 'asc' },
      select: { content: true },
    },
  },
});

type Change = { movieId: string; label: string; before: string[]; after: string[] };
const changes: Change[] = [];
let empty = 0;
for (const { movieId, metadata, movie, chunks } of documents) {
  if (!movieId || !movie) continue;
  const infobox = ((metadata as Record<string, unknown>).infobox ?? {}) as Record<
    string,
    string
  >;
  const after = parseGenres(infobox, chunks.map(({ content }) => content).join(' '));
  const before = movie.genres.map(({ genre }) => genre.name);
  if (!after.length) empty++;
  if (before.join('|') === after.join('|')) continue;
  changes.push({
    movieId,
    label: `${movie.title} (${movie.releaseYear ?? '?'})`,
    before,
    after,
  });
}

const labels = new Map<string, number>();
for (const { after } of changes)
  for (const label of after) labels.set(label, (labels.get(label) ?? 0) + 1);

for (const change of changes.filter(({ label }) =>
  SAMPLES.some((title) => label.startsWith(`${title} (`)),
))
  console.log(
    `${change.label}: [${change.before.join(', ')}] → [${change.after.join(', ')}]`,
  );
console.log(
  `labels: ${[...labels]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 30)
    .map(([label, n]) => `${label} ${n}`)
    .join(', ')}`,
);
console.log(
  `${changes.length} of ${documents.length} movies would change; ${empty} have no defining sentence (no genres)${apply ? '; applying' : ' (dry run)'}`,
);

if (apply) {
  for (const { movieId, after } of changes)
    await prisma.$transaction(async (tx) => {
      await tx.movieGenre.deleteMany({ where: { movieId } });
      for (const name of after) {
        const genre = await tx.genre.upsert({
          where: { name },
          create: { name },
          update: {},
        });
        await tx.movieGenre.create({ data: { movieId, genreId: genre.id } });
      }
    });
  const removed = await prisma.genre.deleteMany({ where: { movies: { none: {} } } });
  console.log(`removed ${removed.count} unused genres`);
}

await prisma.$disconnect();

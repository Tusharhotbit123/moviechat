/**
 * Re-parses budget and box office for every movie from its stored infobox
 * (knowledge_documents.metadata.infobox) with the current money parser.
 * Touches only movies.budget and movies.box_office; no Wikipedia access.
 *
 *   pnpm tsx scripts/backfill-money.ts            # dry run: show what would change
 *   pnpm tsx scripts/backfill-money.ts --apply    # write the changes
 */
import { prisma } from '../src/config/database.js';
import { parseMoney } from '../src/services/knowledge/wikipedia/wikipedia-movie.mapper.js';

const apply = process.argv.includes('--apply');
const documents = await prisma.knowledgeDocument.findMany({
  where: { sourceType: 'wikipedia', status: 'READY', movieId: { not: null } },
  select: {
    movieId: true,
    metadata: true,
    movie: { select: { title: true, releaseYear: true, budget: true, boxOffice: true } },
  },
});

const changes: Array<{
  movieId: string;
  label: string;
  budget: bigint | null;
  boxOffice: bigint | null;
  before: string;
}> = [];
for (const { movieId, metadata, movie } of documents) {
  if (!movieId || !movie) continue;
  const infobox = ((metadata as Record<string, unknown>).infobox ?? {}) as Record<
    string,
    string
  >;
  const budget = parseMoney(infobox.budget);
  const boxOffice = parseMoney(infobox.gross ?? infobox.box_office);
  if (budget === movie.budget && boxOffice === movie.boxOffice) continue;
  changes.push({
    movieId,
    label: `${movie.title} (${movie.releaseYear ?? '?'})`,
    budget,
    boxOffice,
    before: `budget ${movie.budget ?? '—'}, box office ${movie.boxOffice ?? '—'}`,
  });
}

for (const change of changes.slice(0, 15))
  console.log(
    `${change.label}: ${change.before} → budget ${change.budget ?? '—'}, box office ${change.boxOffice ?? '—'}`,
  );
console.log(
  `${changes.length} of ${documents.length} movies would change${apply ? '; applying' : ' (dry run)'}`,
);

if (apply)
  await prisma.$transaction(
    changes.map(({ movieId, budget, boxOffice }) =>
      prisma.movie.update({ where: { id: movieId }, data: { budget, boxOffice } }),
    ),
  );

await prisma.$disconnect();

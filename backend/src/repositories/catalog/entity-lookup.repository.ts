import type { MoviePersonRole } from '@prisma/client';
import { prisma } from '@/config';

export type GazetteerMovieRow = Readonly<{
  id: string;
  title: string;
  originalTitle: string | null;
  releaseYear: number | null;
  aliases: readonly string[];
}>;

export type GazetteerPersonRow = Readonly<{
  name: string;
  roles: readonly MoviePersonRole[];
}>;

export type GazetteerRows = Readonly<{
  movies: readonly GazetteerMovieRow[];
  people: readonly GazetteerPersonRow[];
}>;

/** Loads the names the entity linker matches against: titles, aliases and people. */
export const loadGazetteerRows = async (): Promise<GazetteerRows> => {
  const [movies, people] = await Promise.all([
    prisma.movie.findMany({
      select: {
        id: true,
        title: true,
        originalTitle: true,
        releaseYear: true,
        aliases: { select: { alias: true } },
      },
    }),
    prisma.person.findMany({
      select: { name: true, movies: { select: { role: true }, distinct: ['role'] } },
    }),
  ]);

  return {
    movies: movies.map(({ aliases, ...movie }) => ({
      ...movie,
      aliases: aliases.map(({ alias }) => alias),
    })),
    people: people.map(({ name, movies: roles }) => ({
      name,
      roles: roles.map(({ role }) => role),
    })),
  };
};

import type { Prisma } from '@prisma/client';
import type { WikipediaMovie } from '@/services/knowledge/wikipedia';

export class CatalogWriterRepository {

  static async upsert(movie: WikipediaMovie, tx: Prisma.TransactionClient): Promise<string> {

    const stored = await tx.movie.upsert({
      where: { wikipediaUrl: movie.wikipediaUrl },
      create: {
        title: movie.title,
        originalTitle: movie.originalTitle,
        overview: movie.overview,
        releaseDate: movie.releaseDate,
        releaseYear: movie.releaseYear,
        runtimeMinutes: movie.runtimeMinutes,
        language: movie.language,
        country: movie.country,
        certification: movie.certification,
        collection: movie.collection,
        budget: movie.budget,
        boxOffice: movie.boxOffice,
        wikipediaUrl: movie.wikipediaUrl,
      },
      update: {
        title: movie.title,
        originalTitle: movie.originalTitle,
        overview: movie.overview,
        releaseDate: movie.releaseDate,
        releaseYear: movie.releaseYear,
        runtimeMinutes: movie.runtimeMinutes,
        language: movie.language,
        country: movie.country,
        certification: movie.certification,
        collection: movie.collection,
        budget: movie.budget,
        boxOffice: movie.boxOffice,
      },
    });

    await Promise.all([
      tx.movieGenre.deleteMany({ where: { movieId: stored.id } }),
      tx.moviePerson.deleteMany({ where: { movieId: stored.id } }),
      tx.movieAward.deleteMany({ where: { movieId: stored.id } }),
    ]);
    for (const name of movie.genres) {

      const genre = await tx.genre.upsert({ where: { name }, create: { name }, update: {} });
      await tx.movieGenre.create({ data: { movieId: stored.id, genreId: genre.id } });

    }

    for (const relationship of movie.people) {

      const person = await tx.person.upsert({
        where: { name: relationship.name },
        create: { name: relationship.name },
        update: {},
      });
      await tx.moviePerson.create({ data: { movieId: stored.id, personId: person.id, role: relationship.role } });

    }

    for (const relationship of movie.awards) {

      const award = await tx.award.upsert({
        where: { name: relationship.name },
        create: { name: relationship.name },
        update: {},
      });
      await tx.movieAward.create({
        data: { movieId: stored.id, awardId: award.id, category: relationship.category, won: relationship.won },
      });

    }

    return stored.id;

  }

}

import type { Request, Response } from 'express';
import { TmdbService } from '@/services/movies';
import { success } from '@/utils';

export class MovieController {
  static async search(req: Request, res: Response) {
    return success(
      res,
      await TmdbService.search(String(req.query.q), Number(req.query.page)),
    );
  }

  static async trending(req: Request, res: Response) {
    return success(res, await TmdbService.trending(req.query.window as 'day' | 'week'));
  }

  static async popular(req: Request, res: Response) {
    return success(
      res,
      await TmdbService.popular(req.query.type as 'movie' | 'tv', Number(req.query.page)),
    );
  }

  static async upcoming(req: Request, res: Response) {
    return success(res, await TmdbService.upcoming(Number(req.query.page)));
  }

  static async topRated(req: Request, res: Response) {
    return success(
      res,
      await TmdbService.topRated(
        req.query.type as 'movie' | 'tv',
        Number(req.query.page),
      ),
    );
  }

  static async genres(req: Request, res: Response) {
    return success(res, await TmdbService.genres(req.query.type as 'movie' | 'tv'));
  }

  static async person(req: Request, res: Response) {
    return success(res, await TmdbService.person(Number(req.params.id)));
  }

  static async details(req: Request, res: Response) {
    return success(
      res,
      await TmdbService.details(Number(req.params.id), req.params.type as 'movie' | 'tv'),
    );
  }

  static async recommendations(req: Request, res: Response) {
    return success(
      res,
      await TmdbService.recommendations(
        Number(req.params.id),
        req.params.type as 'movie' | 'tv',
      ),
    );
  }
}

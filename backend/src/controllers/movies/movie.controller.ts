import type { Request, Response } from 'express';
import { TmdbGateway } from '@/gateways/movies';
import { success } from '@/utils';

export class MovieController {
  static async search(req: Request, res: Response) {
    return success(
      res,
      await TmdbGateway.search(String(req.query.q).trim(), Number(req.query.page)),
    );
  }

  static async trending(req: Request, res: Response) {
    return success(res, await TmdbGateway.trending(req.query.window as 'day' | 'week'));
  }

  static async popular(req: Request, res: Response) {
    return success(
      res,
      await TmdbGateway.popular(req.query.type as 'movie' | 'tv', Number(req.query.page)),
    );
  }

  static async upcoming(req: Request, res: Response) {
    return success(res, await TmdbGateway.upcoming(Number(req.query.page)));
  }

  static async topRated(req: Request, res: Response) {
    return success(
      res,
      await TmdbGateway.topRated(
        req.query.type as 'movie' | 'tv',
        Number(req.query.page),
      ),
    );
  }

  static async genres(req: Request, res: Response) {
    return success(res, await TmdbGateway.genres(req.query.type as 'movie' | 'tv'));
  }

  static async person(req: Request, res: Response) {
    return success(res, await TmdbGateway.person(Number(req.params.id)));
  }

  static async details(req: Request, res: Response) {
    return success(
      res,
      await TmdbGateway.details(Number(req.params.id), req.params.type as 'movie' | 'tv'),
    );
  }

  static async recommendations(req: Request, res: Response) {
    return success(
      res,
      await TmdbGateway.recommendations(
        Number(req.params.id),
        req.params.type as 'movie' | 'tv',
      ),
    );
  }
}

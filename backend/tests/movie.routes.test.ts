import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TmdbGateway } from '@/gateways/movies';
import { movieRoutes } from '@/routes/movies';

const responseData = { id: 1726, title: 'Iron Man' };

const app = express();
app.use('/movies', movieRoutes());

beforeEach(() => {
  vi.restoreAllMocks();
});

describe('movie routes', () => {
  it('preserves admin TMDB search behavior', async () => {
    const search = vi.spyOn(TmdbGateway, 'search').mockResolvedValue(responseData);

    const response = await request(app)
      .get('/movies/search')
      .query({ q: '  Iron Man  ', page: '2' });

    expect(response.status).toBe(200);
    expect(search).toHaveBeenCalledWith('Iron Man', 2);
    expect(response.body).toEqual({ success: true, data: responseData });
  });

  it('preserves admin TMDB trending behavior', async () => {
    const trending = vi.spyOn(TmdbGateway, 'trending').mockResolvedValue(responseData);

    const response = await request(app).get('/movies/trending').query({ window: 'week' });

    expect(response.status).toBe(200);
    expect(trending).toHaveBeenCalledWith('week');
    expect(response.body).toEqual({ success: true, data: responseData });
  });

  it('preserves admin TMDB details behavior', async () => {
    const details = vi.spyOn(TmdbGateway, 'details').mockResolvedValue(responseData);

    const response = await request(app).get('/movies/movie/1726');

    expect(response.status).toBe(200);
    expect(details).toHaveBeenCalledWith(1726, 'movie');
    expect(response.body).toEqual({ success: true, data: responseData });
  });

  it('preserves the six remaining public TMDB endpoints', async () => {
    const popular = vi.spyOn(TmdbGateway, 'popular').mockResolvedValue(responseData);
    const upcoming = vi.spyOn(TmdbGateway, 'upcoming').mockResolvedValue(responseData);
    const topRated = vi.spyOn(TmdbGateway, 'topRated').mockResolvedValue(responseData);
    const genres = vi.spyOn(TmdbGateway, 'genres').mockResolvedValue(responseData);
    const recommendations = vi
      .spyOn(TmdbGateway, 'recommendations')
      .mockResolvedValue(responseData);
    const person = vi.spyOn(TmdbGateway, 'person').mockResolvedValue(responseData);

    const responses = await Promise.all([
      request(app).get('/movies/popular').query({ type: 'tv', page: '3' }),
      request(app).get('/movies/upcoming').query({ page: '4' }),
      request(app).get('/movies/top-rated').query({ type: 'movie', page: '5' }),
      request(app).get('/movies/genres').query({ type: 'tv' }),
      request(app).get('/movies/movie/1726/recommendations'),
      request(app).get('/movies/person/500'),
    ]);

    expect(responses.map(({ status }) => status)).toEqual([200, 200, 200, 200, 200, 200]);
    expect(popular).toHaveBeenCalledWith('tv', 3);
    expect(upcoming).toHaveBeenCalledWith(4);
    expect(topRated).toHaveBeenCalledWith('movie', 5);
    expect(genres).toHaveBeenCalledWith('tv');
    expect(recommendations).toHaveBeenCalledWith(1726, 'movie');
    expect(person).toHaveBeenCalledWith(500);
    for (const response of responses)
      expect(response.body).toEqual({ success: true, data: responseData });
  });
});

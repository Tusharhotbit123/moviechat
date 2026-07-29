import { useEffect, useState } from 'react';
import { ArrowLeft, Film, Search, Star } from 'lucide-react';
import { api, type MediaType, type Movie } from '@/api';
import { Badge, Button, Input, Skeleton } from '@/components/atoms';
import { EmptyState } from '@/components/molecules';

export function MoviesPage() {
  const route = window.location.pathname.match(/^\/movies\/(movie|tv)\/(\d+)$/);
  const [selected, setSelected] = useState<{ type: MediaType; id: number } | null>(route ? { type: route[1] as MediaType, id: Number(route[2]) } : null);
  const [movies, setMovies] = useState<Movie[]>([]);
  const [detail, setDetail] = useState<Movie>();
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    setLoading(true); setError('');
    const request = selected ? api.movie(selected.type, selected.id).then(setDetail) : api.trending().then(setMovies);
    void request.catch((reason: Error) => setError(reason.message)).finally(() => setLoading(false));
  }, [selected]);
  const search = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!query.trim()) return;
    setLoading(true); setError(''); setSelected(null);
    try { setMovies(await api.movieSearch(query.trim())); } catch (reason) { setError(reason instanceof Error ? reason.message : 'Search failed'); } finally { setLoading(false); }
  };

  const open = (movie: Movie) => {
    const type: MediaType = movie.media_type === 'tv' ? 'tv' : 'movie';
    window.history.pushState({}, '', `/movies/${type}/${movie.id}`);
    setSelected({ type, id: movie.id });
  };
  if (selected && loading) return <Skeleton lines={7} />;
  if (selected && detail) return (
    <section className="movie-detail">
      {detail.backdrop_path && <img src={api.image(detail.backdrop_path, 'w1280')} alt="" />}
      <div className="movie-detail__scrim" />
      <Button className="movie-detail__back" icon={<ArrowLeft />} onClick={() => { window.history.pushState({}, '', '/movies'); setSelected(null); setDetail(undefined); }}>Back</Button>
      <div className="movie-detail__content"><span className="overline">{selected.type === 'tv' ? 'TV SERIES' : 'MOVIE'} · TMDB #{detail.id}</span><h2>{detail.title ?? detail.name}</h2>{detail.tagline && <em>{detail.tagline}</em>}<div className="chip-row"><Badge tone="warning"><Star />{detail.vote_average?.toFixed(1) ?? '—'}</Badge><Badge>{(detail.release_date ?? detail.first_air_date ?? '').slice(0, 4)}</Badge>{detail.runtime && <Badge>{detail.runtime} min</Badge>}</div><p>{detail.overview || 'No overview is available for this title.'}</p><div className="chip-row">{detail.genres?.map((genre) => <Badge key={genre.id}>{genre.name}</Badge>)}</div></div>
    </section>
  );

  return <div className="page-stack"><form className="explorer-search" onSubmit={search}><Search /><Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search movies and shows…" aria-label="Search movies and shows" /><Button variant="primary" type="submit">Search</Button></form><div className="section-heading"><div><span className="overline">TMDB DISCOVERY</span><h2>{query ? 'Search results' : 'Trending this week'}</h2></div><span>{movies.length} titles</span></div>{error ? <EmptyState error={error} /> : loading ? <div className="poster-grid">{Array.from({ length: 12 }, (_, index) => <Skeleton key={index} lines={1} />)}</div> : movies.length ? <section className="poster-grid">{movies.map((movie) => <button className="poster-card" key={`${movie.media_type}-${movie.id}`} onClick={() => open(movie)}><div>{movie.poster_path ? <img src={api.image(movie.poster_path)} alt="" loading="lazy" /> : <Film />}<Badge tone="warning"><Star />{movie.vote_average?.toFixed(1) ?? '—'}</Badge></div><b title={movie.title ?? movie.name}>{movie.title ?? movie.name}</b><span>{(movie.release_date ?? movie.first_air_date ?? '').slice(0, 4) || 'Coming soon'} · {movie.media_type === 'tv' ? 'Series' : 'Movie'}</span></button>)}</section> : <EmptyState description="No titles matched your search." />}</div>;
}

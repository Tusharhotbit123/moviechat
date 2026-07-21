import { memo } from "react";
import ReactMarkdown from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";
import "highlight.js/styles/github-dark-dimmed.css";
import { ExternalLink, Film, Play, Star } from "lucide-react";
import type { StructuredBlock } from "@/types";

export const MarkdownContent = memo(function MarkdownContent({
  children,
}: {
  children: string;
}) {
  const videos = youtubeIds(children);
  return (
    <>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeHighlight]}
        components={{
          a: ({ href, children: label }) => (
            <a href={href} target="_blank" rel="noreferrer">
              {label}
              <ExternalLink aria-hidden="true" />
            </a>
          ),
          img: ({ src, alt }) => (
            <img src={src} alt={alt ?? ""} loading="lazy" />
          ),
        }}
      >
        {children}
      </ReactMarkdown>
      {videos.map((id) => (
        <YouTubePlayer id={id} key={id} />
      ))}
    </>
  );
});

export const RichContent = memo(function RichContent({
  blocks,
}: {
  blocks: StructuredBlock[];
}) {
  if (!blocks.length) return null;
  return (
    <div className="rich-content">
      {blocks.map((block, index) => (
        <RichBlock block={block} key={`${block.type}-${index}`} />
      ))}
    </div>
  );
});

function RichBlock({ block }: { block: StructuredBlock }) {
  const data = block.data ?? block;
  if (block.type === "text" || block.type === "markdown")
    return (
      <MarkdownContent>{asText(data.content ?? data.text)}</MarkdownContent>
    );
  if (block.type === "image" || block.type === "poster")
    return (
      <figure className="media-image">
        <img
          src={asText(data.url ?? data.src)}
          alt={asText(data.alt, "Movie artwork")}
          loading="lazy"
        />
        {data.caption ? <figcaption>{asText(data.caption)}</figcaption> : null}
      </figure>
    );
  if (block.type === "youtube" || block.type === "trailer") {
    const id = youtubeId(asText(data.videoId ?? data.id ?? data.url));
    return id ? (
      <YouTubePlayer id={id} title={asText(data.title, "Movie trailer")} />
    ) : null;
  }
  if (block.type === "movie") return <MovieCard movie={data} />;
  if (
    block.type === "recommendations" ||
    block.type === "gallery" ||
    block.type === "list"
  ) {
    const items = Array.isArray(data.items) ? data.items : [];
    return (
      <div className="card-rail" aria-label={asText(data.title, block.type)}>
        {items.map((item, index) =>
          item && typeof item === "object" ? (
            <MovieCard
              movie={item as Record<string, unknown>}
              key={asText((item as Record<string, unknown>).id, String(index))}
            />
          ) : null,
        )}
      </div>
    );
  }
  if (block.type === "watchProviders") {
    const items = Array.isArray(data.providers) ? data.providers : [];
    return (
      <section className="provider-card">
        <strong>{asText(data.title, "Where to watch")}</strong>
        <div>
          {items.map((item, index) => (
            <span key={index}>
              {asText(
                typeof item === "object" && item && "name" in item
                  ? (item as Record<string, unknown>).name
                  : item,
              )}
            </span>
          ))}
        </div>
      </section>
    );
  }
  if (block.type === "links" || block.type === "citations") {
    const links = Array.isArray(data.items) ? data.items : [];
    return (
      <div className="rich-links">
        {links.map((item, index) => {
          const link = item as Record<string, unknown>;
          return (
            <a
              href={asText(link.url ?? link.uri, "#")}
              target="_blank"
              rel="noreferrer"
              key={index}
            >
              {asText(link.title ?? link.label, "Open link")}
              <ExternalLink />
            </a>
          );
        })}
      </div>
    );
  }
  if (block.type === "table" && Array.isArray(data.rows))
    return <MarkdownContent>{tableMarkdown(data)}</MarkdownContent>;
  return null;
}

const MovieCard = memo(function MovieCard({
  movie,
}: {
  movie: Record<string, unknown>;
}) {
  const poster = asText(movie.posterUrl ?? movie.poster ?? movie.poster_path);
  const title = asText(movie.title ?? movie.name, "Untitled");
  const rating = movie.rating ?? movie.vote_average;
  return (
    <article className="movie-card">
      <div className="movie-poster">
        {poster ? (
          <img src={poster} alt={`Poster for ${title}`} loading="lazy" />
        ) : (
          <Film />
        )}
      </div>
      <div>
        <strong>{title}</strong>
        <small>{asText(movie.releaseDate ?? movie.year)}</small>
        {rating ? (
          <span>
            <Star /> {asText(rating)}
          </span>
        ) : null}
        {movie.overview ? <p>{asText(movie.overview)}</p> : null}
        {movie.trailerUrl ? (
          <a href={asText(movie.trailerUrl)} target="_blank" rel="noreferrer">
            <Play /> Trailer
          </a>
        ) : null}
      </div>
    </article>
  );
});

function youtubeId(value: string): string | null {
  const match = value.match(/(?:youtu\.be\/|v=|embed\/)?([\w-]{11})(?:\b|$)/);
  return match?.[1] ?? null;
}

function youtubeIds(value: string): string[] {
  const matches = value.matchAll(
    /(?:https?:\/\/)?(?:www\.)?(?:youtube\.com\/(?:watch\?[^\s)]*?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{11})/g,
  );
  return [
    ...new Set([...matches].flatMap((match) => (match[1] ? [match[1]] : []))),
  ];
}

function YouTubePlayer({
  id,
  title = "YouTube trailer",
}: {
  id: string;
  title?: string;
}) {
  return (
    <div className="video-card">
      <iframe
        src={`https://www.youtube-nocookie.com/embed/${id}`}
        title={title}
        loading="lazy"
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
        referrerPolicy="strict-origin-when-cross-origin"
        allowFullScreen
      />
    </div>
  );
}

function tableMarkdown(data: Record<string, unknown>): string {
  const rows: unknown[] = Array.isArray(data.rows)
    ? data.rows.map((item: unknown) => item)
    : [];
  const headers: unknown[] = Array.isArray(data.headers)
    ? data.headers.map((item: unknown) => item)
    : Object.keys(rows[0] && typeof rows[0] === "object" ? rows[0] : {});
  if (!headers.length) return "";
  const values = rows.map((row) =>
    Array.isArray(row)
      ? row.map((item: unknown) => item)
      : headers.map((key) => (row as Record<string, unknown>)[asText(key)]),
  );
  return `| ${headers.map((item) => asText(item)).join(" | ")} |\n| ${headers.map(() => "---").join(" | ")} |\n${values.map((row) => `| ${row.map((item) => asText(item)).join(" | ")} |`).join("\n")}`;
}

function asText(value: unknown, fallback = ""): string {
  return typeof value === "string" || typeof value === "number"
    ? String(value)
    : fallback;
}

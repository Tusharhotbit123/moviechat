import { memo } from "react";
import { ExternalLink, Film, Play, Star } from "lucide-react";
import { TrailerCard } from "@/components/molecules/TrailerCard";
import type { StructuredBlock } from "@/types";
import { MarkdownContent } from "./MarkdownContent";

export const RichContent = memo(function RichContent({
  blocks,
}: {
  blocks: StructuredBlock[];
}) {
  const orderedBlocks = normalizeBlocks(blocks);
  if (!orderedBlocks.length) return null;
  return (
    <div className="mt-5 grid gap-3">
      {orderedBlocks.map((block, index) => (
        <RichBlock block={block} key={`${block.type}-${index}`} />
      ))}
    </div>
  );
});

const blockPriority: Record<string, number> = {
  trailer: 10,
  youtube: 10,
  movie: 20,
  poster: 30,
  image: 30,
  watchProviders: 40,
  recommendations: 50,
  gallery: 50,
  list: 50,
  links: 60,
  table: 70,
  text: 80,
  markdown: 80,
};

function normalizeBlocks(blocks: StructuredBlock[]) {
  const seen = new Set<string>();
  return blocks
    .filter((block) => block.type !== "citations")
    .filter((block) => {
      const data = block.data ?? block;
      const identity = `${block.type}:${asText(data.videoId ?? data.id ?? data.url, JSON.stringify(data))}`;
      if (seen.has(identity)) return false;
      seen.add(identity);
      return true;
    })
    .sort(
      (left, right) =>
        (blockPriority[left.type] ?? 100) - (blockPriority[right.type] ?? 100),
    );
}

function RichBlock({ block }: { block: StructuredBlock }) {
  const data = block.data ?? block;
  if (block.type === "text" || block.type === "markdown")
    return (
      <MarkdownContent>{asText(data.content ?? data.text)}</MarkdownContent>
    );
  if (block.type === "image" || block.type === "poster")
    return (
      <figure>
        <img
          className="max-h-[500px] max-w-full rounded-xl"
          src={asText(data.url ?? data.src)}
          alt={asText(data.alt, "Movie artwork")}
          loading="lazy"
        />
        {data.caption ? (
          <figcaption className="text-[9px] text-[#8a919f]">
            {asText(data.caption)}
          </figcaption>
        ) : null}
      </figure>
    );
  if (block.type === "youtube" || block.type === "trailer") {
    const id = youtubeId(asText(data.videoId ?? data.id ?? data.url));
    return id ? <TrailerCard data={{ ...data, videoId: id }} /> : null;
  }
  if (block.type === "movie") return <MovieCard movie={data} />;
  if (
    block.type === "recommendations" ||
    block.type === "gallery" ||
    block.type === "list"
  ) {
    const items = Array.isArray(data.items) ? data.items : [];
    return (
      <div
        className="flex snap-x gap-2.5 overflow-x-auto pb-2.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        aria-label={asText(data.title, block.type)}
      >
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
      <section className="rounded-xl border border-[#252a34] bg-[#13171d] p-3">
        <strong>{asText(data.title, "Where to watch")}</strong>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {items.map((item, index) => (
            <span
              className="rounded-md bg-[#20242c] px-2 py-1 text-[9px]"
              key={index}
            >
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
  if (block.type === "links") {
    const links = Array.isArray(data.items) ? data.items : [];
    return (
      <div className="flex flex-wrap gap-2">
        {links.map((item, index) => {
          const link = item as Record<string, unknown>;
          return (
            <a
              href={asText(link.url ?? link.uri, "#")}
              target="_blank"
              rel="noreferrer"
              key={index}
              className="flex items-center gap-1 rounded-lg border border-[#252a34] px-2.5 py-2 text-[9px] text-[#a89beb] no-underline"
            >
              {asText(link.title ?? link.label, "Open link")}
              <ExternalLink className="w-3" />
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
    <article className="flex w-[310px] shrink-0 snap-start gap-3 rounded-xl border border-[#2c323d] bg-[#13171d] p-3">
      <div className="grid aspect-[2/3] w-[78px] shrink-0 place-items-center overflow-hidden rounded-lg bg-[#20242c]">
        {poster ? (
          <img
            className="size-full object-cover"
            src={poster}
            alt={`Poster for ${title}`}
            loading="lazy"
          />
        ) : (
          <Film className="w-3" />
        )}
      </div>
      <div className="flex min-w-0 flex-col items-start gap-1">
        <strong className="font-['Manrope',sans-serif] text-xs font-semibold">
          {title}
        </strong>
        <small className="text-[#8a919f]">
          {asText(movie.releaseDate ?? movie.year)}
        </small>
        {rating ? (
          <span className="flex items-center gap-1 text-[9px] text-[#e6bd67]">
            <Star className="w-3" /> {asText(rating)}
          </span>
        ) : null}
        {movie.overview ? (
          <p className="m-0 line-clamp-3 text-[9px] leading-relaxed text-[#929aa7]">
            {asText(movie.overview)}
          </p>
        ) : null}
        {movie.trailerUrl ? (
          <a
            className="flex items-center gap-1 text-[9px] text-[#e6bd67]"
            href={asText(movie.trailerUrl)}
            target="_blank"
            rel="noreferrer"
          >
            <Play className="w-3" /> Trailer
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

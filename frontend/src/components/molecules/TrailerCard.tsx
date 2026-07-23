import { useState } from "react";
import {
  BookOpen,
  Clapperboard,
  ExternalLink,
  Play,
  Star,
  Users,
} from "lucide-react";
import { asText, cn } from "@/utils";

type Section = "plot" | "cast" | "reviews" | "similar";

const actions = [
  { id: "plot", label: "Plot Summary", icon: BookOpen },
  { id: "cast", label: "Cast & Crew", icon: Users },
  { id: "reviews", label: "Reviews", icon: Star },
  { id: "similar", label: "Similar Movies", icon: Clapperboard },
] as const;

export function TrailerCard({ data }: { data: Record<string, unknown> }) {
  const [playing, setPlaying] = useState(false);
  const [section, setSection] = useState<Section | null>(null);
  const videoId = asText(data.videoId ?? data.trailerId);
  const title = asText(data.trailerTitle ?? data.title, "Official Trailer");
  const youtubeUrl = asText(
    data.url ?? data.trailerUrl,
    `https://www.youtube.com/watch?v=${videoId}`,
  );
  const thumbnail = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

  if (!videoId) return null;

  return (
    <section className="grid w-full gap-3" aria-label={`${title} trailer`}>
      <div className="grid w-full overflow-hidden rounded-2xl border border-white/10 bg-white/[0.035] p-2 shadow-2xl backdrop-blur-xl transition hover:border-white/15 hover:bg-white/[0.055] md:grid-cols-[minmax(280px,44%)_1fr] md:gap-4">
        <div className="relative aspect-video w-full overflow-hidden rounded-xl bg-black">
          {playing ? (
            <iframe
              className="absolute inset-0 size-full border-0"
              src={`https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&rel=0`}
              title={title}
              loading="lazy"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              referrerPolicy="strict-origin-when-cross-origin"
              allowFullScreen
            />
          ) : (
            <button
              className="group relative block size-full cursor-pointer border-0 bg-[#11141a] p-0"
              type="button"
              onClick={() => setPlaying(true)}
              aria-label={`Play ${title} in chat`}
            >
              <img
                className="size-full object-cover transition duration-500 group-hover:scale-[1.025]"
                src={thumbnail}
                alt=""
                loading="lazy"
              />
              <span className="absolute inset-0 grid place-items-center bg-black/10 transition group-hover:bg-black/20">
                <span className="grid size-12 place-items-center rounded-full bg-white text-[#15131a] shadow-xl transition group-hover:scale-105">
                  <Play className="ml-0.5 w-[18px] fill-current" />
                </span>
              </span>
            </button>
          )}
        </div>

        <div className="flex min-w-0 flex-col justify-center gap-3 p-3 md:p-2">
          <div className="grid min-w-0 gap-1">
            <span className="text-[10px] font-semibold tracking-widest text-[#a99af5] uppercase">
              {asText(data.trailerSource, "YouTube")}
            </span>
            <strong className="line-clamp-2 text-sm leading-snug font-semibold text-[#f2f3f6]">
              {title}
            </strong>
            {data.duration ? (
              <span className="text-[11px] text-[#777f8d]">
                {asText(data.duration)}
              </span>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              className="flex cursor-pointer items-center gap-1.5 rounded-full border-0 bg-white px-3 py-2 text-[11px] font-semibold text-[#15171b] transition hover:bg-[#ebe7ff]"
              type="button"
              onClick={() => setPlaying(true)}
            >
              <Play className="w-3 fill-current" /> Play here
            </button>
            <a
              className="flex items-center gap-1.5 rounded-full px-3 py-2 text-[11px] text-[#9ca3b0] no-underline transition hover:bg-white/5 hover:text-white"
              href={youtubeUrl}
              target="_blank"
              rel="noreferrer"
            >
              YouTube <ExternalLink className="w-3" />
            </a>
          </div>
        </div>
      </div>

      <div className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {actions.map(({ id, label, icon: Icon }) => (
          <button
            className={cn(
              "flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.025] px-3 py-2 text-[11px] text-[#9ca3b0] transition hover:border-white/15 hover:bg-white/[0.055] hover:text-white",
              section === id &&
                "border-[#8d72e5]/35 bg-[#8d72e5]/10 text-[#c5b9ff]",
            )}
            type="button"
            onClick={() => setSection(section === id ? null : id)}
            aria-expanded={section === id}
            key={id}
          >
            <Icon className="w-3.5" /> {label}
          </button>
        ))}
      </div>

      {section ? <Disclosure section={section} data={data} /> : null}
    </section>
  );
}

function Disclosure({
  section,
  data,
}: {
  section: Section;
  data: Record<string, unknown>;
}) {
  const value =
    section === "plot"
      ? asText(data.plot, "Plot details are not available yet.")
      : section === "cast"
        ? listText(data.cast, "Cast and crew details are not available yet.")
        : section === "reviews"
          ? reviewText(data)
          : listText(
              data.similarMovies,
              "Similar movies are not available yet.",
            );
  return (
    <div className="rounded-xl bg-white/[0.025] p-4 text-xs leading-relaxed text-[#b7bdc7] transition-all motion-reduce:transition-none">
      <span className="mb-2 block text-[10px] font-bold tracking-widest text-[#777f8c] uppercase">
        {actions.find((item) => item.id === section)?.label}
      </span>
      <p className="m-0">{value}</p>
    </div>
  );
}

function listText(value: unknown, fallback: string) {
  if (!Array.isArray(value) || !value.length) return fallback;
  return value
    .slice(0, 8)
    .map((item) =>
      typeof item === "object" && item
        ? asText(
            (item as Record<string, unknown>).name ??
              (item as Record<string, unknown>).title,
          )
        : asText(item),
    )
    .filter(Boolean)
    .join(" · ");
}

function reviewText(data: Record<string, unknown>) {
  const rating = Number(data.rating ?? data.voteAverage);
  return Number.isFinite(rating) && rating > 0
    ? `${rating.toFixed(1)}/10 TMDB rating${data.voteCount ? ` from ${Number(data.voteCount).toLocaleString()} votes` : ""}.`
    : "Review scores are not available yet.";
}

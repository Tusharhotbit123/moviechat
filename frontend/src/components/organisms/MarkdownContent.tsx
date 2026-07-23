import { memo } from "react";
import { ExternalLink } from "lucide-react";
import ReactMarkdown from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";
import { TrailerCard } from "@/components/molecules/TrailerCard";
import { cn } from "@/utils";

export const MarkdownContent = memo(function MarkdownContent({
  children,
  renderVideos = true,
}: {
  children: string;
  renderVideos?: boolean;
}) {
  const videos = renderVideos ? youtubeIds(children) : [];
  const heading =
    "mt-6 mb-2 font-['Manrope',sans-serif] text-base font-bold text-[#f0f2f6] first:mt-0";
  return (
    <>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeHighlight]}
        components={{
          a: ({ href, children: value }) => (
            <a
              className="inline-flex items-center gap-1 text-[#b7abff] no-underline hover:underline"
              href={href}
              target="_blank"
              rel="noreferrer"
            >
              {value}
              <ExternalLink className="w-2.5" aria-hidden="true" />
            </a>
          ),
          img: ({ src, alt }) => (
            <img
              className="my-3.5 block max-h-[460px] max-w-full rounded-xl"
              src={src}
              alt={alt ?? ""}
              loading="lazy"
            />
          ),
          p: ({ children: value }) => (
            <p className="mb-3 first:mt-0 last:mb-0">{value}</p>
          ),
          h1: ({ children: value }) => <h1 className={heading}>{value}</h1>,
          h2: ({ children: value }) => <h2 className={heading}>{value}</h2>,
          h3: ({ children: value }) => <h3 className={heading}>{value}</h3>,
          ul: ({ children: value }) => <ul className="pl-6">{value}</ul>,
          ol: ({ children: value }) => <ol className="pl-6">{value}</ol>,
          li: ({ children: value }) => (
            <li className="my-2 pl-1 marker:text-[#a99af5]">{value}</li>
          ),
          blockquote: ({ children: value }) => (
            <blockquote className="my-4 border-l-2 border-[#7769bb] bg-[#12151a] px-4 py-1 text-[#aeb5c1]">
              {value}
            </blockquote>
          ),
          code: ({ children: value, className }) => (
            <code
              className={cn(
                "rounded bg-[#20232b] px-1.5 py-0.5 font-mono text-[11px] text-[#e6c8ff]",
                className,
              )}
            >
              {value}
            </code>
          ),
          pre: ({ children: value }) => (
            <pre className="overflow-x-auto rounded-xl border border-[#2b303a] bg-[#11141a] p-4 [&>code]:bg-transparent [&>code]:p-0 [&>code]:text-inherit">
              {value}
            </pre>
          ),
          table: ({ children: value }) => (
            <table className="my-4 block w-full overflow-x-auto rounded-xl border border-[#252a34] [border-spacing:0]">
              {value}
            </table>
          ),
          th: ({ children: value }) => (
            <th className="border-r border-b border-[#252a34] bg-[#171b22] px-3 py-2 text-left whitespace-nowrap text-[#f0f2f5]">
              {value}
            </th>
          ),
          td: ({ children: value }) => (
            <td className="border-r border-b border-[#252a34] px-3 py-2 text-left whitespace-nowrap">
              {value}
            </td>
          ),
        }}
      >
        {children}
      </ReactMarkdown>
      {videos.map((id) => (
        <TrailerCard data={{ videoId: id }} key={id} />
      ))}
    </>
  );
});

function youtubeIds(value: string): string[] {
  const matches = value.matchAll(
    /(?:https?:\/\/)?(?:www\.)?(?:youtube\.com\/(?:watch\?[^\s)]*?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{11})/g,
  );
  return [
    ...new Set([...matches].flatMap((match) => (match[1] ? [match[1]] : []))),
  ];
}

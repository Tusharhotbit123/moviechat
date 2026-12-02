import { memo, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Source } from "@/types/chat";

const CITE = "#cite-";

// "[3]" → a link the renderer below turns into a citation marker; real markdown links "[x](…)" are left alone.
const linkCitations = (text: string) =>
  text.replace(/\[(\d{1,3})\](?!\()/g, `[$1](${CITE}$1)`);

const Citation = ({ number, source }: { number: string; source?: Source }) => {
  const style =
    "ml-0.5 inline-grid h-4 min-w-4 place-items-center rounded-pill bg-surface-hover px-1 align-[0.15em] text-[0.65rem] font-medium text-ink-muted no-underline";

  return source?.sourceUri ? (
    <a
      href={source.sourceUri}
      target="_blank"
      rel="noreferrer"
      title={source.title}
      className={`${style} hover:text-ink`}
    >
      {number}
    </a>
  ) : (
    <span title={source?.title} className={style}>
      {number}
    </span>
  );
};

const components = (sources: Source[]): Components => ({
  a: ({ href, children }) =>
    href?.startsWith(CITE) ? (
      <Citation
        number={href.slice(CITE.length)}
        source={sources[Number(href.slice(CITE.length)) - 1]}
      />
    ) : (
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        className="text-accent hover:underline"
      >
        {children}
      </a>
    ),
  p: ({ children }) => <p className="my-3 first:mt-0 last:mb-0">{children}</p>,
  ul: ({ children }) => (
    <ul className="my-3 list-disc space-y-1 pl-6">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="my-3 list-decimal space-y-1 pl-6">{children}</ol>
  ),
  h1: ({ children }) => <Heading>{children}</Heading>,
  h2: ({ children }) => <Heading>{children}</Heading>,
  h3: ({ children }) => <Heading>{children}</Heading>,
  strong: ({ children }) => (
    <strong className="font-semibold text-ink">{children}</strong>
  ),
  blockquote: ({ children }) => (
    <blockquote className="my-3 border-l-2 border-line-strong pl-4 text-ink-muted">
      {children}
    </blockquote>
  ),
  table: ({ children }) => (
    <div className="my-3 overflow-x-auto">
      <table className="w-full border-collapse text-sm">{children}</table>
    </div>
  ),
  th: ({ children }) => (
    <th className="border-b border-line-strong px-3 py-2 text-left font-medium">
      {children}
    </th>
  ),
  td: ({ children }) => (
    <td className="border-b border-line px-3 py-2">{children}</td>
  ),
  code: ({ children }) => (
    <code className="rounded-md bg-surface-raised px-1.5 py-0.5 text-sm">
      {children}
    </code>
  ),
});

const Heading = ({ children }: { children: ReactNode }) => (
  <h3 className="mt-5 mb-2 text-base font-semibold text-ink first:mt-0">
    {children}
  </h3>
);

/** An answer's markdown, with `[n]` citations linked to their sources. */
export const Markdown = memo(function Markdown({
  text,
  sources,
}: {
  text: string;
  sources: Source[];
}) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={components(sources)}>
      {linkCitations(text)}
    </ReactMarkdown>
  );
});

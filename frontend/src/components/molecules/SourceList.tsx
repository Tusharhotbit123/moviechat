"use client";

import { useState } from "react";
import type { Source } from "@/types/chat";

const VISIBLE = 4;

/** The numbered sources an answer cites; `[n]` in the answer is item n here. */
export const SourceList = ({ sources }: { sources: Source[] }) => {
  const [expanded, setExpanded] = useState(false);
  if (!sources.length) return null;
  const shown = expanded ? sources : sources.slice(0, VISIBLE);

  return (
    <section aria-label="Sources" className="flex flex-wrap items-center gap-2">
      {shown.map((source, index) => {
        const label = (
          <>
            <span className="text-ink-faint">{index + 1}</span>
            <span className="truncate">{source.title}</span>
          </>
        );
        const style =
          "inline-flex max-w-64 items-center gap-2 rounded-pill border border-line px-3 py-1 text-xs text-ink-muted transition-colors duration-200 ease-standard";

        return source.sourceUri ? (
          <a
            key={source.id}
            href={source.sourceUri}
            target="_blank"
            rel="noreferrer"
            className={`${style} hover:border-line-strong hover:text-ink`}
          >
            {label}
          </a>
        ) : (
          <span key={source.id} className={style}>
            {label}
          </span>
        );
      })}
      {sources.length > VISIBLE && (
        <button
          type="button"
          onClick={() => setExpanded(!expanded)}
          className="cursor-pointer px-1 text-xs text-ink-faint hover:text-ink"
        >
          {expanded ? "Show fewer" : `+${sources.length - VISIBLE} more`}
        </button>
      )}
    </section>
  );
};

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import type { Source } from "@/types";
export const CitationPanel = ({ sources }: { sources: Source[] }) => {
  const [open, setOpen] = useState(false);
  return (
    <div className="citation-panel">
      <button onClick={() => setOpen(!open)}>
        {sources.length} sources <ChevronDown />
      </button>
      {open && (
        <div>
          {sources.map((source, index) => (
            <a
              href={source.sourceUri ?? source.uri}
              target="_blank"
              rel="noreferrer"
              key={source.id ?? index}
            >
              <span>{index + 1}</span>
              {source.title}
            </a>
          ))}
        </div>
      )}
    </div>
  );
};

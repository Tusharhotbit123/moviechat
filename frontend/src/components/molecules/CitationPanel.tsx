import { useState } from "react";
import { ChevronDown } from "lucide-react";
import type { Source } from "@/types";
export const CitationPanel = ({ sources }: { sources: Source[] }) => {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-3.5">
      <button
        className="flex cursor-pointer items-center gap-1 rounded-2xl border border-[#2e3440] bg-[#12161c] px-2 py-1.5 text-[9px] text-[#8d96a6]"
        onClick={() => setOpen(!open)}
      >
        {sources.length} sources <ChevronDown className="w-3" />
      </button>
      {open && (
        <div className="mt-2 grid gap-1">
          {sources.map((source, index) => (
            <a
              href={source.sourceUri ?? source.uri}
              target="_blank"
              rel="noreferrer"
              key={source.id ?? index}
              className="flex items-center gap-2 text-[10px] text-[#9ea6b4] no-underline"
            >
              <span className="grid size-[18px] place-items-center rounded-full bg-[#20242d] text-[8px]">
                {index + 1}
              </span>
              {source.title}
            </a>
          ))}
        </div>
      )}
    </div>
  );
};

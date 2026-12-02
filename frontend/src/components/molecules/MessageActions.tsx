"use client";

import { useState } from "react";
import { Check, Copy, RotateCcw } from "lucide-react";
import { IconButton } from "@/components/atoms";

type Props = {
  content: string;
  latencyMs?: number;
  disabled: boolean;
  onRetry: () => void;
};

const seconds = (ms: number) =>
  ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;

/** Copy and retry for an answer, plus how long it took. */
export const MessageActions = ({
  content,
  latencyMs,
  disabled,
  onRetry,
}: Props) => {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard can be blocked; nothing else to do.
    }
  };

  return (
    <div className="-ml-2 flex items-center gap-1 text-ink-faint">
      <IconButton
        label={copied ? "Copied" : "Copy answer"}
        className="size-8 [&_svg]:size-4"
        onClick={() => void copy()}
      >
        {copied ? <Check /> : <Copy />}
      </IconButton>
      <IconButton
        label="Ask again"
        className="size-8 [&_svg]:size-4"
        disabled={disabled}
        onClick={onRetry}
      >
        <RotateCcw />
      </IconButton>
      {latencyMs !== undefined && (
        <span className="ml-1 text-xs">{seconds(latencyMs)}</span>
      )}
    </div>
  );
};

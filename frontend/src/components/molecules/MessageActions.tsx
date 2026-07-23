import { useState } from "react";
import {
  Bookmark,
  Check,
  Copy,
  RefreshCw,
  Share2,
  ThumbsDown,
  ThumbsUp,
} from "lucide-react";
import { Button } from "@/components/atoms";
import { cn } from "@/utils";
const active = "bg-[#1a1e25] text-[#d6dbe3]";
export const MessageActions = ({
  content,
  busy,
  onRegenerate,
}: {
  content: string;
  busy: boolean;
  onRegenerate: () => void;
}) => {
  const [copied, setCopied] = useState(false);
  const [bookmarked, setBookmarked] = useState(false);
  const [rating, setRating] = useState<"up" | "down" | null>(null);
  const copy = async () => {
    await navigator.clipboard.writeText(content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };
  const share = async () => {
    if (navigator.share)
      await navigator.share({ title: "MovieChat answer", text: content });
    else await navigator.clipboard.writeText(content);
  };
  return (
    <div className="mt-3 flex min-h-[30px] items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 max-[760px]:opacity-100">
      <Button
        variant="icon"
        onClick={() => void copy()}
        aria-label="Copy answer"
      >
        {copied ? <Check /> : <Copy />}
      </Button>
      <Button
        variant="icon"
        onClick={onRegenerate}
        disabled={busy}
        aria-label="Regenerate answer"
      >
        <RefreshCw />
      </Button>
      <Button
        variant="icon"
        onClick={() => void share()}
        aria-label="Share answer"
      >
        <Share2 />
      </Button>
      <Button
        variant="icon"
        className={cn(bookmarked && active)}
        onClick={() => setBookmarked(!bookmarked)}
        aria-label="Bookmark answer"
      >
        <Bookmark />
      </Button>
      <span className="flex-1" />
      <Button
        variant="icon"
        className={cn(rating === "up" && active)}
        onClick={() => setRating(rating === "up" ? null : "up")}
        aria-label="Good answer"
      >
        <ThumbsUp />
      </Button>
      <Button
        variant="icon"
        className={cn(rating === "down" && active)}
        onClick={() => setRating(rating === "down" ? null : "down")}
        aria-label="Bad answer"
      >
        <ThumbsDown />
      </Button>
    </div>
  );
};

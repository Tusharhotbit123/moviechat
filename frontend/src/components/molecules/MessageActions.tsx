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
    <div className="message-actions">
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
        className={bookmarked ? "active" : ""}
        onClick={() => setBookmarked(!bookmarked)}
        aria-label="Bookmark answer"
      >
        <Bookmark />
      </Button>
      <span />
      <Button
        variant="icon"
        className={rating === "up" ? "active" : ""}
        onClick={() => setRating(rating === "up" ? null : "up")}
        aria-label="Good answer"
      >
        <ThumbsUp />
      </Button>
      <Button
        variant="icon"
        className={rating === "down" ? "active" : ""}
        onClick={() => setRating(rating === "down" ? null : "down")}
        aria-label="Bad answer"
      >
        <ThumbsDown />
      </Button>
    </div>
  );
};

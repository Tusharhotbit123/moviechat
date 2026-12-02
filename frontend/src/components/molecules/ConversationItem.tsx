import { Trash2 } from "lucide-react";
import { IconButton } from "@/components/atoms";
import { cn } from "@/lib/cn";
import type { Conversation } from "@/types/chat";

type Props = {
  conversation: Conversation;
  active: boolean;
  onOpen: () => void;
  onDelete: () => void;
};

/** One saved conversation in the history list. */
export const ConversationItem = ({
  conversation,
  active,
  onOpen,
  onDelete,
}: Props) => (
  <li
    className={cn(
      "group flex items-center rounded-2xl transition-colors duration-200 ease-standard hover:bg-surface-hover",
      active && "bg-surface-raised",
    )}
  >
    <button
      type="button"
      onClick={onOpen}
      aria-current={active || undefined}
      className="min-w-0 flex-1 cursor-pointer truncate px-4 py-3 text-left text-sm text-ink-muted group-hover:text-ink"
    >
      {conversation.title}
    </button>
    <IconButton
      label={`Delete “${conversation.title}”`}
      onClick={onDelete}
      className="mr-1 size-8 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 max-md:opacity-100 [&_svg]:size-4"
    >
      <Trash2 />
    </IconButton>
  </li>
);

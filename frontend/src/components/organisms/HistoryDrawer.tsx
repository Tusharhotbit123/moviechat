"use client";

import { useEffect, useState } from "react";
import { Plus, X } from "lucide-react";
import { Button, IconButton } from "@/components/atoms";
import { ConfirmDialog, ConversationItem } from "@/components/molecules";
import { cn } from "@/lib/cn";
import type { Conversation } from "@/types/chat";

type Props = {
  open: boolean;
  conversations: Conversation[];
  activeId: string | null;
  onClose: () => void;
  onNew: () => void;
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
};

/** Saved chats, in a panel that slides in from the right. */
export const HistoryDrawer = ({
  open,
  conversations,
  activeId,
  onClose,
  onNew,
  onOpen,
  onDelete,
}: Props) => {
  const [deleting, setDeleting] = useState<Conversation | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) =>
      event.key === "Escape" && !deleting && onClose();
    window.addEventListener("keydown", onKey);

    return () => window.removeEventListener("keydown", onKey);
  }, [open, deleting, onClose]);

  return (
    <>
      <div
        aria-hidden="true"
        onClick={onClose}
        className={cn(
          "fixed inset-0 z-30 bg-black/50 transition-opacity duration-300 ease-standard",
          open ? "opacity-100" : "pointer-events-none opacity-0",
        )}
      />
      <aside
        aria-label="Your chats"
        aria-hidden={!open}
        inert={!open}
        className={cn(
          "fixed inset-y-0 right-0 z-40 flex w-full max-w-sm flex-col border-l border-line bg-surface transition-transform duration-300 ease-standard",
          open ? "translate-x-0" : "translate-x-full",
        )}
      >
        <div className="flex h-20 shrink-0 items-center justify-between px-6">
          <h2 className="text-lg font-semibold">Your chats</h2>
          <IconButton label="Close" onClick={onClose}>
            <X />
          </IconButton>
        </div>
        <div className="px-4 pb-4">
          <Button className="w-full" onClick={onNew}>
            <Plus /> New chat
          </Button>
        </div>
        {conversations.length ? (
          <ul className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-2 pb-6">
            {conversations.map((conversation) => (
              <ConversationItem
                key={conversation.id}
                conversation={conversation}
                active={conversation.id === activeId}
                onOpen={() => onOpen(conversation.id)}
                onDelete={() => setDeleting(conversation)}
              />
            ))}
          </ul>
        ) : (
          <p className="px-6 pt-8 text-center text-sm text-ink-faint">
            No chats yet. Your conversations are saved in this browser.
          </p>
        )}
      </aside>
      <ConfirmDialog
        open={Boolean(deleting)}
        title="Delete this chat?"
        description={`“${deleting?.title ?? ""}” will be removed from this browser.`}
        confirmLabel="Delete"
        onCancel={() => setDeleting(null)}
        onConfirm={() => {
          if (deleting) onDelete(deleting.id);
          setDeleting(null);
        }}
      />
    </>
  );
};

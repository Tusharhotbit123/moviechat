import { useState } from "react";
import { MessageCircle, Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/atoms";
import { ConfirmDialog } from "@/components/molecules";
import type { Conversation } from "@/types";
export const Sidebar = ({
  open,
  conversations,
  selectedId,
  onClose,
  onNew,
  onOpen,
  onDelete,
}: {
  open: boolean;
  conversations: Conversation[];
  selectedId: string;
  onClose: () => void;
  onNew: () => void;
  onOpen: (id: string) => void;
  onDelete: (id: string) => Promise<void>;
}) => (
  <SidebarContent
    open={open}
    conversations={conversations}
    selectedId={selectedId}
    onClose={onClose}
    onNew={onNew}
    onOpen={onOpen}
    onDelete={onDelete}
  />
);

const SidebarContent = ({
  open,
  conversations,
  selectedId,
  onClose,
  onNew,
  onOpen,
  onDelete,
}: {
  open: boolean;
  conversations: Conversation[];
  selectedId: string;
  onClose: () => void;
  onNew: () => void;
  onOpen: (id: string) => void;
  onDelete: (id: string) => Promise<void>;
}) => {
  const [pending, setPending] = useState<Conversation | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const confirm = async () => {
    if (!pending) return;
    setBusy(true);
    setError("");
    try {
      await onDelete(pending.id);
      setPending(null);
    } catch {
      setError("The chat could not be deleted. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <aside
        className={`sidebar ${open ? "open" : ""}`}
        aria-label="Conversation history"
      >
        <div className="sidebar-top">
          <Button className="new-chat" onClick={onNew}>
            <Plus /> New chat
          </Button>
          <Button
            variant="icon"
            className="close-sidebar"
            onClick={onClose}
            aria-label="Close conversations"
          >
            <X />
          </Button>
        </div>
        <span className="eyebrow">RECENT CONVERSATIONS</span>
        <nav>
          {conversations.map((conversation) => (
            <div
              className={conversation.id === selectedId ? "selected" : ""}
              key={conversation.id}
            >
              <button
                className="conversation-link"
                onClick={() => onOpen(conversation.id)}
              >
                <MessageCircle />
                <span>{conversation.title}</span>
              </button>
              <button
                className="delete-chat"
                onClick={() => setPending(conversation)}
                aria-label={`Delete ${conversation.title}`}
                title="Delete chat"
              >
                <Trash2 />
              </button>
            </div>
          ))}
        </nav>
      </aside>
      {open && (
        <button
          className="sidebar-scrim"
          aria-label="Close conversations"
          onClick={onClose}
        />
      )}
      <ConfirmDialog
        open={Boolean(pending)}
        title="Delete this chat?"
        description={
          error ||
          `“${pending?.title ?? "This conversation"}” will be removed from your history.`
        }
        busy={busy}
        onCancel={() => {
          setPending(null);
          setError("");
        }}
        onConfirm={() => void confirm()}
      />
    </>
  );
};

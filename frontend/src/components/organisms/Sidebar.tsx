import { useState } from "react";
import { MessageCircle, Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/atoms";
import { ConfirmDialog } from "@/components/molecules";
import type { Conversation } from "@/types";
import { cn } from "@/utils";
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
        className={cn(
          "min-h-0 w-[250px] shrink-0 overflow-y-auto border-r border-[#252a34] bg-[#0c0e12e8] p-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden max-[760px]:fixed max-[760px]:inset-y-0 max-[760px]:left-0 max-[760px]:z-40 max-[760px]:w-[min(290px,86vw)] max-[760px]:-translate-x-[102%] max-[760px]:shadow-2xl max-[760px]:transition-transform",
          open && "max-[760px]:translate-x-0",
        )}
        aria-label="Conversation history"
      >
        <div className="flex gap-2">
          <Button
            className="min-h-10 w-full border-[#303642] bg-[#171b22] text-[11px] font-semibold"
            onClick={onNew}
          >
            <Plus /> New chat
          </Button>
          <Button
            variant="icon"
            className="hidden shrink-0 max-[760px]:flex"
            onClick={onClose}
            aria-label="Close conversations"
          >
            <X />
          </Button>
        </div>
        <span className="mx-2.5 mt-6 mb-2 block text-[8px] font-bold tracking-[.14em] text-[#5e6674]">
          RECENT CONVERSATIONS
        </span>
        <nav className="grid gap-0.5">
          {conversations.map((conversation) => (
            <div
              className={cn(
                "group flex min-w-0 items-center rounded-lg text-[#858d9b] hover:bg-[#181c23] hover:text-[#e4e7ed]",
                conversation.id === selectedId &&
                  "bg-[#181c23] text-[#e4e7ed] shadow-[inset_2px_0_#f07850]",
              )}
              key={conversation.id}
            >
              <button
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 border-0 bg-transparent px-2.5 py-2 text-left text-[10px] text-inherit [&_svg]:w-3.5 [&_svg]:shrink-0 [&_span]:overflow-hidden [&_span]:text-ellipsis [&_span]:whitespace-nowrap"
                onClick={() => onOpen(conversation.id)}
              >
                <MessageCircle />
                <span>{conversation.title}</span>
              </button>
              <button
                className="mr-1 grid size-7 shrink-0 cursor-pointer place-items-center rounded-md border-0 bg-transparent text-[#656d79] opacity-0 hover:bg-[#292e37] hover:text-[#ef8d7a] focus-visible:opacity-100 group-hover:opacity-100 max-[760px]:opacity-100 [&_svg]:w-3.5"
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
          className="fixed inset-0 z-[39] hidden cursor-pointer border-0 bg-black/60 max-[760px]:block"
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

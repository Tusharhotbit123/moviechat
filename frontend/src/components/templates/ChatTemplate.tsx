import type { ReactNode, RefObject, UIEventHandler } from "react";
import { ChevronDown, Menu } from "lucide-react";
import { Button } from "@/components/atoms";
export const ChatTemplate = ({
  sidebar,
  header,
  messages,
  composer,
  scrollerRef,
  onScroll,
  onMenu,
  showNew,
  onNewMessages,
}: {
  sidebar: ReactNode;
  header: ReactNode;
  messages: ReactNode;
  composer: ReactNode;
  scrollerRef: RefObject<HTMLDivElement | null>;
  onScroll: UIEventHandler<HTMLDivElement>;
  onMenu: () => void;
  showNew: boolean;
  onNewMessages: () => void;
}) => (
  <main className="chat-workspace">
    <Button
      variant="icon"
      className="mobile-menu"
      onClick={onMenu}
      aria-label="Open conversations"
    >
      <Menu />
    </Button>
    {sidebar}
    <section className="chat-panel">
      {header}
      <div
        className="messages"
        ref={scrollerRef}
        onScroll={onScroll}
        aria-live="polite"
      >
        {messages}
      </div>
      {showNew && (
        <button className="new-messages" onClick={onNewMessages}>
          <ChevronDown /> New messages
        </button>
      )}
      {composer}
    </section>
  </main>
);

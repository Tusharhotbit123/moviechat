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
  <main className="relative flex min-h-0 flex-1 overflow-hidden">
    <Button
      variant="icon"
      className="fixed top-3 left-3 z-30 hidden max-[760px]:grid"
      onClick={onMenu}
      aria-label="Open conversations"
    >
      <Menu />
    </Button>
    {sidebar}
    <section className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      {header}
      <div
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain scroll-smooth [scrollbar-gutter:stable] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        ref={scrollerRef}
        onScroll={onScroll}
        aria-live="polite"
      >
        {messages}
      </div>
      {showNew && (
        <button
          className="absolute bottom-[104px] left-1/2 z-[6] flex -translate-x-1/2 cursor-pointer items-center gap-1.5 rounded-2xl border border-[#3c4350] bg-[#20252ed9] px-3 py-2 text-[10px] text-[#e4e8ef] shadow-xl backdrop-blur"
          onClick={onNewMessages}
        >
          <ChevronDown className="w-3.5" /> New messages
        </button>
      )}
      {composer}
    </section>
  </main>
);

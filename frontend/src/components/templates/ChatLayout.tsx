import type { ReactNode, RefObject, UIEventHandler } from "react";

type Props = {
  header: ReactNode;
  composer: ReactNode;
  footer: ReactNode;
  scrollRef: RefObject<HTMLDivElement | null>;
  onScroll: UIEventHandler<HTMLDivElement>;
  children: ReactNode;
};

/** Full-height page: header on top, scrolling content, composer and footer pinned to the bottom. */
export const ChatLayout = ({
  header,
  composer,
  footer,
  scrollRef,
  onScroll,
  children,
}: Props) => (
  <div className="flex h-dvh flex-col">
    {header}
    <main
      ref={scrollRef}
      onScroll={onScroll}
      className="min-h-0 flex-1 overflow-y-auto"
    >
      {children}
    </main>
    <div className="shrink-0 px-4 pt-2 pb-2 md:px-12 md:pb-4">
      <div className="mx-auto w-full max-w-6xl">{composer}</div>
    </div>
    <div className="pb-[env(safe-area-inset-bottom)]">{footer}</div>
  </div>
);

import type { ReactNode, RefObject, UIEventHandler } from "react";

type Props = {
  header: ReactNode;
  composer: ReactNode;
  overlay?: ReactNode;
  scrollRef: RefObject<HTMLDivElement | null>;
  onScroll: UIEventHandler<HTMLDivElement>;
  children: ReactNode;
};

/** Full-height page: header on top, scrolling content, composer pinned to the bottom. */
export const ChatLayout = ({
  header,
  composer,
  overlay,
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
    <div className="shrink-0 px-4 pt-2 pb-[max(1.5rem,env(safe-area-inset-bottom))] md:px-12 md:pb-16">
      <div className="mx-auto w-full max-w-6xl">{composer}</div>
    </div>
    {overlay}
  </div>
);

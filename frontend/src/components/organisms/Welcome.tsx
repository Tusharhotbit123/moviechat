import { HotbitIcon, Separator } from "@/components/atoms";

/** The empty state before the first question, with the maker's mark as a faint watermark. */
export const Welcome = () => (
  <div className="grid h-full place-content-center justify-items-center px-6 pb-16 text-center">
    <h1 className="text-5xl font-light tracking-tight text-ink md:text-7xl">
      MovieChat
    </h1>
    <p className="mt-3 text-lg text-ink-muted md:text-2xl">
      Your AI companion for movies.
    </p>
    <div className="mt-10 flex items-center gap-3 text-ink opacity-30 select-none md:mt-14">
      <HotbitIcon className="size-5 md:size-6" />
      <Separator vertical className="h-5 md:h-6" />
      <span className="text-sm font-semibold tracking-tight md:text-base">
        Hotbit AI <span className="font-normal">R&amp;D</span>
      </span>
    </div>
  </div>
);

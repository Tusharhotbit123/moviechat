import { CircleUserRound } from "lucide-react";
import { ReelIcon } from "@/components/atoms";

/** Brand on the left; the profile icon on the right is a placeholder with no action yet. */
export const AppHeader = () => (
  <header className="flex h-16 shrink-0 items-center justify-between px-6 md:h-24 md:px-20">
    <a href="/" className="flex items-center gap-3 text-ink">
      <ReelIcon className="size-7 text-ink-muted md:size-9" />
      <span className="text-xl font-medium tracking-tight md:text-2xl">
        MovieChat
      </span>
    </a>
    <CircleUserRound
      aria-hidden="true"
      className="size-7 stroke-[1.25] text-ink-muted md:size-8"
    />
  </header>
);

import { CircleUserRound } from "lucide-react";
import { IconButton, ReelIcon } from "@/components/atoms";

/** Brand on the left; the button on the right opens your saved chats. */
export const AppHeader = ({ onOpenHistory }: { onOpenHistory: () => void }) => (
  <header className="flex h-16 shrink-0 md:h-24 items-center justify-between px-6 md:px-20">
    <a href="/" className="flex items-center gap-3 text-ink">
      <ReelIcon className="size-7 text-ink-muted md:size-9" />
      <span className="text-xl font-medium tracking-tight md:text-2xl">
        MovieChat
      </span>
    </a>
    <IconButton
      label="Your chats"
      onClick={onOpenHistory}
      className="[&_svg]:size-7 [&_svg]:stroke-[1.25] md:size-11 md:[&_svg]:size-8"
    >
      <CircleUserRound />
    </IconButton>
  </header>
);

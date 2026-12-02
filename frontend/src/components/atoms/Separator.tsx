import { cn } from "@/lib/cn";

/** A thin divider line. */
export const Separator = ({
  vertical = false,
  className,
}: {
  vertical?: boolean;
  className?: string;
}) => (
  <span
    role="separator"
    aria-orientation={vertical ? "vertical" : "horizontal"}
    className={cn(
      "block shrink-0 bg-line",
      vertical ? "h-6 w-px" : "h-px w-full",
      className,
    )}
  />
);

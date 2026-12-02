import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/cn";

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  /** Required: an icon button has no visible text. */
  label: string;
  tone?: "plain" | "filled";
};

const tones = {
  plain: "text-ink-muted hover:bg-surface-hover hover:text-ink",
  filled:
    "bg-ink-muted text-canvas hover:bg-ink disabled:bg-ink-faint disabled:text-canvas",
};

/** A round button that shows only an icon. */
export const IconButton = ({
  label,
  tone = "plain",
  className,
  type = "button",
  ...props
}: Props) => (
  <button
    type={type}
    aria-label={label}
    title={label}
    className={cn(
      "inline-grid size-10 shrink-0 cursor-pointer place-items-center rounded-pill transition-colors duration-200 ease-standard disabled:cursor-default [&_svg]:size-5",
      tones[tone],
      className,
    )}
    {...props}
  />
);

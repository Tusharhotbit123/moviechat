import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/cn";

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md";
};

const variants = {
  primary: "bg-ink text-canvas hover:bg-white",
  secondary: "border border-line-strong text-ink hover:bg-surface-hover",
  ghost: "text-ink-muted hover:bg-surface-hover hover:text-ink",
  danger: "bg-danger text-canvas hover:brightness-110",
};

const sizes = { sm: "h-8 px-3 text-xs", md: "h-10 px-4 text-sm" };

/** A button with a text label. */
export const Button = ({
  variant = "secondary",
  size = "md",
  className,
  type = "button",
  ...props
}: Props) => (
  <button
    type={type}
    className={cn(
      "inline-flex cursor-pointer items-center justify-center gap-2 rounded-pill font-medium transition-colors duration-200 ease-standard disabled:cursor-default disabled:opacity-40 [&_svg]:size-4",
      variants[variant],
      sizes[size],
      className,
    )}
    {...props}
  />
);

import type { ReactNode } from "react";
import { cn } from "@/utils";
export const Avatar = ({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) => (
  <span
    className={cn("grid shrink-0 place-items-center rounded-lg", className)}
  >
    {children}
  </span>
);

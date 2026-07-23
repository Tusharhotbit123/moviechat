import type { HTMLAttributes } from "react";
import { cn } from "@/utils";
export const Card = ({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn("rounded-xl border border-[#2c323d] bg-[#13171d]", className)}
    {...props}
  />
);

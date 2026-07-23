import { forwardRef, type InputHTMLAttributes } from "react";
import { cn } from "@/utils";
export const Input = forwardRef<
  HTMLInputElement,
  InputHTMLAttributes<HTMLInputElement>
>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    className={cn(
      "w-full rounded-lg border border-[#2d333e] bg-[#11141a] p-3 text-white outline-none focus:border-[#8f715f] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#aa9af5]",
      className,
    )}
    {...props}
  />
));
Input.displayName = "Input";

import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "@/utils";
type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "icon";
};
const variants = {
  primary:
    "bg-gradient-to-br from-[#ef7a52] to-[#d85533] px-4 py-3 font-bold text-white",
  secondary:
    "border-[#303642] bg-[#171b22] px-3 py-2 text-[#eceef3] hover:bg-[#1b2029]",
  ghost: "bg-transparent px-3 py-2 text-[#8992a1] hover:text-white",
  icon: "size-[34px] bg-transparent p-0 text-[#838b99] hover:bg-[#191d24] hover:text-[#e8ebf0] [&_svg]:w-4",
};
export const Button = forwardRef<HTMLButtonElement, Props>(
  ({ variant = "secondary", className, ...props }, ref) => (
    <button
      ref={ref}
      className={cn(
        "inline-flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-transparent text-xs transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#aa9af5] disabled:cursor-default disabled:opacity-40",
        variants[variant],
        className,
      )}
      {...props}
    />
  ),
);
Button.displayName = "Button";

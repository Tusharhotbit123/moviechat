import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "@/utils";
type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "icon";
};
export const Button = forwardRef<HTMLButtonElement, Props>(
  ({ variant = "secondary", className, ...props }, ref) => (
    <button
      ref={ref}
      className={cn("ui-button", `ui-button-${variant}`, className)}
      {...props}
    />
  ),
);
Button.displayName = "Button";

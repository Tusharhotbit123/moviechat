import type { HTMLAttributes } from "react";
export const Heading = (props: HTMLAttributes<HTMLHeadingElement>) => (
  <h1
    className="font-['Manrope',sans-serif] text-3xl font-bold tracking-tight"
    {...props}
  />
);
export const Text = (props: HTMLAttributes<HTMLParagraphElement>) => (
  <p className="text-sm leading-relaxed text-[#858d9b]" {...props} />
);

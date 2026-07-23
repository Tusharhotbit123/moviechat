import type { ReactNode } from "react";
export const Badge = ({ children }: { children: ReactNode }) => (
  <span className="mb-2 inline-block text-[8px] text-[#777f8e]">
    {children}
  </span>
);

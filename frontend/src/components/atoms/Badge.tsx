import type { ReactNode } from "react";
export const Badge = ({ children }: { children: ReactNode }) => (
  <span className="ui-badge">{children}</span>
);

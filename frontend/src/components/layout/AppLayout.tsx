import type { ReactNode } from "react";
import { LogOut } from "lucide-react";
import { Button } from "@/components/atoms";
import { Brand } from "@/components/molecules";
export const AppLayout = ({
  children,
  onLogout,
}: {
  children: ReactNode;
  onLogout: () => void;
}) => (
  <div className="app-shell">
    <header className="app-header">
      <Brand />
      <span className="header-label">AI movie companion</span>
      <Button
        variant="icon"
        className="logout"
        aria-label="Sign out"
        onClick={onLogout}
      >
        <LogOut />
      </Button>
    </header>
    {children}
  </div>
);

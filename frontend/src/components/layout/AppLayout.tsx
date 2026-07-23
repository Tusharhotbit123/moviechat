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
  <div className="flex h-dvh flex-col overflow-hidden bg-[#090a0d] bg-[radial-gradient(circle_at_75%_-20%,#1d1928_0,transparent_28%)]">
    <header className="z-20 flex h-[58px] shrink-0 items-center border-b border-[#252a34] bg-[#0b0d11e8] px-[22px] backdrop-blur-lg max-[760px]:px-3.5 max-[760px]:pl-14">
      <Brand />
      <span className="ml-4 border-l border-[#252a34] pl-4 text-[10px] text-[#646b78] max-[760px]:hidden">
        AI movie companion
      </span>
      <Button
        variant="icon"
        className="ml-auto"
        aria-label="Sign out"
        onClick={onLogout}
      >
        <LogOut />
      </Button>
    </header>
    {children}
  </div>
);

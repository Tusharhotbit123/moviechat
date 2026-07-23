import { MoreHorizontal, Sparkles } from "lucide-react";
import { Avatar, Button } from "@/components/atoms";
export const ChatHeader = ({
  status,
  busy,
}: {
  status: string;
  busy: boolean;
}) => (
  <header className="flex h-[60px] shrink-0 items-center justify-between border-b border-[#20242d] bg-[#0a0c10b8] px-6 max-[760px]:px-3.5">
    <div className="flex items-center gap-2.5">
      <Avatar className="size-8 bg-[#252039] text-[#a99af5]">
        <Sparkles className="w-4" />
      </Avatar>
      <div className="grid">
        <b className="font-['Manrope',sans-serif] text-[11px] font-semibold">
          MovieChat
        </b>
        <small className="text-[8px] text-[#707887]">
          <i
            className={`mr-1.5 inline-block size-[5px] rounded-full ${busy ? "animate-pulse bg-[#f0a65d]" : "bg-[#54ce8c]"}`}
          />
          {status}
        </small>
      </div>
    </div>
    <Button variant="icon" aria-label="Conversation options">
      <MoreHorizontal />
    </Button>
  </header>
);

import { MoreHorizontal, Sparkles } from "lucide-react";
import { Avatar, Button } from "@/components/atoms";
export const ChatHeader = ({
  status,
  busy,
}: {
  status: string;
  busy: boolean;
}) => (
  <header className="chat-header">
    <div>
      <Avatar className="assistant-mark">
        <Sparkles />
      </Avatar>
      <div>
        <b>MovieChat</b>
        <small>
          <i className={busy ? "working" : ""} />
          {status}
        </small>
      </div>
    </div>
    <Button variant="icon" aria-label="Conversation options">
      <MoreHorizontal />
    </Button>
  </header>
);

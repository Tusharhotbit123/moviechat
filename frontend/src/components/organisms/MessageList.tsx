import { Clapperboard } from "lucide-react";
import { STARTER_PROMPTS } from "@/constants";
import type { ChatMessage } from "@/types";
import { MessageRow } from "./MessageRow";
export const MessageList = ({
  messages,
  busy,
  onPrompt,
  onRegenerate,
}: {
  messages: ChatMessage[];
  busy: boolean;
  onPrompt: (value: string) => void;
  onRegenerate: (message: ChatMessage) => void;
}) =>
  messages.length ? (
    <div className="message-column">
      {messages.map((message, index) => (
        <MessageRow
          message={message}
          busy={busy}
          streaming={busy && index === messages.length - 1}
          onRegenerate={() => onRegenerate(message)}
          key={message.id}
        />
      ))}
    </div>
  ) : (
    <div className="message-column">
      <div className="empty-state">
        <span>
          <Clapperboard />
        </span>
        <h1>What are we watching?</h1>
        <p>
          Explore stories, unpack endings, compare films, or find your next
          favorite.
        </p>
        <div>
          {STARTER_PROMPTS.map((prompt) => (
            <button onClick={() => onPrompt(prompt)} key={prompt}>
              {prompt}
            </button>
          ))}
        </div>
      </div>
    </div>
  );

import type { ChatMessage } from "@/types/chat";
import { Message } from "./Message";

type Props = {
  messages: ChatMessage[];
  busy: boolean;
  onRetry: (message: ChatMessage) => void;
};

/** The conversation so far, in a centred reading column. */
export const MessageList = ({ messages, busy, onRetry }: Props) => (
  <div
    aria-live="polite"
    className="mx-auto flex w-full max-w-3xl flex-col gap-10 px-6 pt-6 pb-10"
  >
    {messages.map((message) => (
      <Message
        key={message.id}
        message={message}
        busy={busy}
        onRetry={onRetry}
      />
    ))}
  </div>
);

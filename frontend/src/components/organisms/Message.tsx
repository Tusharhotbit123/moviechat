import { memo } from "react";
import { TypingIndicator } from "@/components/atoms";
import { MessageActions, SourceList } from "@/components/molecules";
import { cn } from "@/lib/cn";
import type { ChatMessage } from "@/types/chat";
import { Markdown } from "./Markdown";

type Props = {
  message: ChatMessage;
  busy: boolean;
  onRetry: (message: ChatMessage) => void;
};

const Question = ({ text }: { text: string }) => (
  <article className="flex justify-end">
    <p className="max-w-[85%] whitespace-pre-wrap rounded-3xl bg-surface-raised px-5 py-3 text-base leading-7 text-ink">
      {text}
    </p>
  </article>
);

const Answer = ({ message, busy, onRetry }: Props) => (
  <article aria-busy={message.pending} className="flex flex-col gap-4">
    {message.pending ? (
      <TypingIndicator />
    ) : (
      <div
        className={cn(
          "text-base leading-7 text-ink/90",
          message.error && "text-danger",
        )}
      >
        <Markdown text={message.content} sources={message.sources ?? []} />
      </div>
    )}
    {!message.pending && !message.error && (
      <SourceList sources={message.sources ?? []} />
    )}
    {!message.pending && (
      <MessageActions
        content={message.content}
        latencyMs={message.error ? undefined : message.latencyMs}
        disabled={busy}
        onRetry={() => onRetry(message)}
      />
    )}
  </article>
);

/** One turn in the conversation: a question or an answer. */
export const Message = memo(function Message(props: Props) {
  return props.message.role === "user" ? (
    <Question text={props.message.content} />
  ) : (
    <Answer {...props} />
  );
});

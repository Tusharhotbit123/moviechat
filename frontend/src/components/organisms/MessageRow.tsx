import { lazy, memo, Suspense } from "react";
import { Sparkles } from "lucide-react";
import { Avatar, Badge, Loader } from "@/components/atoms";
import { CitationPanel, MessageActions } from "@/components/molecules";
import type { ChatMessage } from "@/types";
const MarkdownContent = lazy(() =>
  import("./RichContent").then((module) => ({
    default: module.MarkdownContent,
  })),
);
const RichContent = lazy(() =>
  import("./RichContent").then((module) => ({ default: module.RichContent })),
);
export const MessageRow = memo(
  ({
    message,
    busy,
    streaming,
    onRegenerate,
  }: {
    message: ChatMessage;
    busy: boolean;
    streaming: boolean;
    onRegenerate: () => void;
  }) => {
    if (message.role === "user")
      return (
        <article className="message user">
          <div className="user-message">{message.content}</div>
        </article>
      );
    return (
      <article className={`message assistant ${message.error ? "failed" : ""}`}>
        <Avatar className="message-avatar">
          <Sparkles />
        </Avatar>
        <div className="assistant-response">
          {message.cached && <Badge>Instant answer · cached</Badge>}
          {message.content ? (
            <div className="markdown">
              <Suspense fallback={<p>{message.content}</p>}>
                <MarkdownContent>{message.content}</MarkdownContent>
              </Suspense>
              {streaming && <i className="stream-cursor" />}
            </div>
          ) : (
            <Loader />
          )}
          <Suspense fallback={null}>
            <RichContent blocks={message.blocks ?? []} />
          </Suspense>
          {message.sources?.length ? (
            <CitationPanel sources={message.sources} />
          ) : null}
          {!streaming && message.content && (
            <MessageActions
              content={message.content}
              busy={busy}
              onRegenerate={onRegenerate}
            />
          )}
        </div>
      </article>
    );
  },
);
MessageRow.displayName = "MessageRow";

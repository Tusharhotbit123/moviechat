import { lazy, memo, Suspense } from "react";
import { Sparkles } from "lucide-react";
import { Avatar, Badge, Loader } from "@/components/atoms";
import { MessageActions } from "@/components/molecules";
import type { ChatMessage } from "@/types";
import { cn } from "@/utils";
const MarkdownContent = lazy(() =>
  import("./MarkdownContent").then((module) => ({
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
        <article className="mb-8 flex justify-end [contain-intrinsic-size:auto_150px] [content-visibility:auto]">
          <div className="max-w-[min(75%,610px)] whitespace-pre-wrap rounded-[18px_18px_4px_18px] border border-[#292e39] bg-[#1a1e25] px-4 py-2.5 text-[13px] leading-relaxed text-[#e5e8ed] max-[760px]:max-w-[88%]">
            {message.content}
          </div>
        </article>
      );
    return (
      <article className="group mb-10 flex items-start gap-3.5 [contain-intrinsic-size:auto_150px] [content-visibility:auto]">
        <Avatar className="mt-0.5 size-7 rounded-full bg-gradient-to-br from-[#7c4de8] to-[#34245f] text-white shadow-[0_6px_20px_#6d43d42e] max-[760px]:hidden">
          <Sparkles className="w-4" />
        </Avatar>
        <div
          className={cn(
            "w-[min(100%,760px)] min-w-0 text-[#d9dde5]",
            message.error && "text-[#efb0a8]",
          )}
        >
          {message.cached && <Badge>Instant answer · cached</Badge>}
          {message.content ? (
            <div className="break-words text-[14px] leading-[1.78] text-[#e1e4ea]">
              <Suspense fallback={<p>{message.content}</p>}>
                <MarkdownContent
                  renderVideos={
                    !streaming &&
                    !message.blocks?.some((block) =>
                      ["trailer", "youtube"].includes(block.type),
                    )
                  }
                >
                  {message.content}
                </MarkdownContent>
              </Suspense>
              {streaming && (
                <i className="ml-1 inline-block h-4 w-1.5 animate-pulse bg-[#a99af5] align-[-2px]" />
              )}
            </div>
          ) : (
            <Loader />
          )}
          {!streaming ? (
            <Suspense fallback={null}>
              <RichContent blocks={message.blocks ?? []} />
            </Suspense>
          ) : null}
          {!streaming && message.content && (
            <>
              {typeof message.latencyMs === "number" && (
                <p className="mt-3 text-[11px] text-[#7f8795]">
                  Answered in{" "}
                  {message.latencyMs < 1000
                    ? `${message.latencyMs} ms`
                    : `${(message.latencyMs / 1000).toFixed(1)} s`}
                </p>
              )}
              <MessageActions
                content={message.content}
                busy={busy}
                onRegenerate={onRegenerate}
              />
            </>
          )}
        </div>
      </article>
    );
  },
);
MessageRow.displayName = "MessageRow";

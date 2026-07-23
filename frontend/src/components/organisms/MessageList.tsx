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
    <div className="mx-auto w-[min(820px,calc(100%-40px))] py-9 max-[760px]:w-[calc(100%-24px)] max-[760px]:pt-6">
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
    <div className="mx-auto w-[min(820px,calc(100%-40px))] py-9 max-[760px]:w-[calc(100%-24px)] max-[760px]:pt-6">
      <div className="mx-auto mt-[8vh] max-w-[630px] text-center max-[760px]:mt-[5vh]">
        <span className="mx-auto grid size-[54px] place-items-center rounded-2xl border border-[#322b3d] bg-[#211919] text-[#f07850]">
          <Clapperboard />
        </span>
        <h1 className="mt-5 mb-2 font-['Manrope',sans-serif] text-3xl font-bold tracking-[-.04em]">
          What are we watching?
        </h1>
        <p className="text-xs text-[#858d9b]">
          Explore stories, unpack endings, compare films, or find your next
          favorite.
        </p>
        <div className="mt-6 grid grid-cols-2 gap-2 max-[760px]:grid-cols-1">
          {STARTER_PROMPTS.map((prompt) => (
            <button
              className="cursor-pointer rounded-xl border border-[#2b303a] bg-[#11141a] px-3.5 py-3 text-left text-[10px] text-[#9ba3b1] hover:border-[#454c59] hover:text-[#e1e4ea]"
              onClick={() => onPrompt(prompt)}
              key={prompt}
            >
              {prompt}
            </button>
          ))}
        </div>
      </div>
    </div>
  );

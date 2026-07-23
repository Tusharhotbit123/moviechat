import { useRef } from "react";
import { Send, Square } from "lucide-react";
import { Button } from "@/components/atoms";
import { useAutoResize } from "@/hooks";
type Props = {
  value: string;
  busy: boolean;
  onChange: (value: string) => void;
  onSend: () => void;
  onStop: () => void;
};
export const ChatComposer = ({
  value,
  busy,
  onChange,
  onSend,
  onStop,
}: Props) => {
  const ref = useRef<HTMLTextAreaElement>(null);
  useAutoResize(ref, value);
  return (
    <div className="shrink-0 bg-[linear-gradient(transparent,#090a0d_18%)] px-[max(20px,calc((100%-820px)/2))] pt-2.5 pb-2 max-[760px]:px-2.5 max-[760px]:pt-2 max-[760px]:pb-[calc(7px+env(safe-area-inset-bottom))]">
      <form
        className="flex items-end gap-2 rounded-[17px] border border-[#353b47] bg-[#14171d] p-2 pl-3.5 shadow-xl transition focus-within:border-[#59526f]"
        onSubmit={(event) => {
          event.preventDefault();
          onSend();
        }}
      >
        <textarea
          ref={ref}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.ctrlKey && !event.shiftKey) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
          rows={1}
          placeholder="Ask about a movie, scene, filmmaker, or what to watch…"
          aria-label="Message MovieChat"
          disabled={busy}
          className="h-6 max-h-48 min-w-0 flex-1 resize-none overflow-y-auto border-0 bg-transparent py-1.5 text-[13px] leading-6 text-[#f0f2f5] outline-none placeholder:text-[#666e7c] disabled:opacity-70 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        />
        {busy ? (
          <Button
            type="button"
            className="size-[38px] shrink-0 rounded-xl bg-none bg-[#ebeef3] p-0 text-[#17191e]"
            onClick={onStop}
            aria-label="Stop generation"
          >
            <Square />
          </Button>
        ) : (
          <Button
            className="size-[38px] shrink-0 rounded-xl bg-gradient-to-br from-[#ef7952] to-[#d95a36] p-0 text-white"
            disabled={!value.trim()}
            aria-label="Send message"
          >
            <Send />
          </Button>
        )}
      </form>
      <small className="block pt-2 text-center text-[8px] text-[#555d6a]">
        MovieChat can make mistakes. Check important information.
      </small>
    </div>
  );
};

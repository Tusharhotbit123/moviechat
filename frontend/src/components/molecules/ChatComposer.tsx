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
    <div className="composer-area">
      <form
        className="composer"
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
        />
        {busy ? (
          <Button
            type="button"
            className="send-button stop"
            onClick={onStop}
            aria-label="Stop generation"
          >
            <Square />
          </Button>
        ) : (
          <Button
            className="send-button"
            disabled={!value.trim()}
            aria-label="Send message"
          >
            <Send />
          </Button>
        )}
      </form>
      <small>MovieChat can make mistakes. Check important information.</small>
    </div>
  );
};

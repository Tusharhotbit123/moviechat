"use client";

import { useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { ArrowUp, Plus, Square } from "lucide-react";
import { IconButton, Separator } from "@/components/atoms";
import { useAutoResize } from "@/hooks/useAutoResize";
import { questionProblem } from "@/lib/chatApi";

type Props = {
  busy: boolean;
  onSend: (question: string) => void;
  onStop: () => void;
};

/** The pill-shaped composer: a "+" placeholder, the question, and send or stop. */
export const ChatInput = ({ busy, onSend, onStop }: Props) => {
  const [value, setValue] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  useAutoResize(ref, value);
  const problem = questionProblem(value);
  const tooLong = Boolean(value.trim()) && Boolean(problem);

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (busy || problem) return;
    onSend(value);
    setValue("");
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    )
      submit(event);
  };

  return (
    <form
      onSubmit={submit}
      className="flex items-end gap-3 rounded-[2rem] border border-line-strong bg-surface/90 p-2 md:rounded-[2.5rem] md:p-4 shadow-float backdrop-blur-xl transition-colors duration-200 ease-standard focus-within:border-ink-faint"
    >
      {/* Not wired up yet: announced as disabled, with a "Coming soon" tooltip on hover and focus. */}
      <span className="group relative shrink-0">
        <IconButton
          label="Coming soon"
          title={undefined}
          aria-disabled="true"
          className="cursor-not-allowed bg-surface-raised text-ink-faint hover:bg-surface-raised hover:text-ink-faint md:size-12 md:[&_svg]:size-6"
        >
          <Plus />
        </IconButton>
        <span
          role="tooltip"
          className="pointer-events-none absolute bottom-full left-1/2 mb-2 -translate-x-1/2 rounded-lg bg-surface-raised px-2.5 py-1 text-xs whitespace-nowrap text-ink opacity-0 shadow-float transition-opacity duration-150 group-focus-within:opacity-100 group-hover:opacity-100"
        >
          Coming soon
        </span>
      </span>
      <Separator vertical className="mb-2 md:mb-1 md:h-8" />
      <textarea
        ref={ref}
        value={value}
        rows={1}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={onKeyDown}
        placeholder="Ask about any movie, person, or topic..."
        aria-label="Ask MovieChat"
        aria-invalid={tooLong}
        className="min-w-0 flex-1 resize-none self-center bg-transparent py-2 overflow-y-auto text-base leading-7 text-ink [scrollbar-width:none] md:text-lg outline-none placeholder:text-ink-faint focus-visible:outline-none"
      />
      {busy ? (
        <IconButton
          label="Stop"
          tone="filled"
          onClick={onStop}
          className="md:size-12"
        >
          <Square className="!size-3.5 fill-current" />
        </IconButton>
      ) : (
        <IconButton
          label="Send"
          tone="filled"
          type="submit"
          disabled={Boolean(problem)}
          className="md:size-12 md:[&_svg]:size-6"
        >
          <ArrowUp />
        </IconButton>
      )}
    </form>
  );
};

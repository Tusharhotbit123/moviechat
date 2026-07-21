import { useLayoutEffect, type RefObject } from "react";
import { CHAT } from "@/constants";
export function useAutoResize(
  ref: RefObject<HTMLTextAreaElement | null>,
  value: string,
) {
  useLayoutEffect(() => {
    const area = ref.current;
    if (!area) return;
    area.style.height = "0px";
    area.style.height = `${Math.min(area.scrollHeight, CHAT.composerMaxHeight)}px`;
  }, [ref, value]);
}

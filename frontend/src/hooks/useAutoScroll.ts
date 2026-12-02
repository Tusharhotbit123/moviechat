import { useCallback, useEffect, useRef, type RefObject } from "react";
import { config } from "@/lib/config";

/** Keeps a scroll container pinned to the bottom when content changes, unless the user scrolled up. */
export function useAutoScroll(
  ref: RefObject<HTMLElement | null>,
  content: unknown,
) {
  const pinned = useRef(true);

  const onScroll = useCallback(() => {
    const node = ref.current;
    if (!node) return;
    pinned.current =
      node.scrollHeight - node.scrollTop - node.clientHeight <
      config.scrollThreshold;
  }, [ref]);

  useEffect(() => {
    const node = ref.current;
    if (node && pinned.current)
      node.scrollTo({ top: node.scrollHeight, behavior: "smooth" });
  }, [ref, content]);

  return onScroll;
}

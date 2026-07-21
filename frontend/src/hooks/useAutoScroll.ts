import { useCallback, useRef, useState, type RefObject } from "react";
import { CHAT } from "@/constants";
export function useAutoScroll(ref: RefObject<HTMLDivElement | null>) {
  const pinned = useRef(true);
  const [atBottom, setAtBottom] = useState(true);
  const [hasNew, setHasNew] = useState(false);
  const scrollToBottom = useCallback(
    (behavior: ScrollBehavior = "smooth") => {
      const node = ref.current;
      if (!node) return;
      node.scrollTo({ top: node.scrollHeight, behavior });
      pinned.current = true;
      setAtBottom(true);
      setHasNew(false);
    },
    [ref],
  );
  const onScroll = useCallback(() => {
    const node = ref.current;
    if (!node) return;
    const close =
      node.scrollHeight - node.scrollTop - node.clientHeight <
      CHAT.scrollThreshold;
    pinned.current = close;
    setAtBottom(close);
    if (close) setHasNew(false);
  }, [ref]);
  return { pinned, atBottom, hasNew, setHasNew, scrollToBottom, onScroll };
}

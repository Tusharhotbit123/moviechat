import { useLayoutEffect, type RefObject } from "react";
import { config } from "@/lib/config";

/** Grows a textarea with its content, up to the composer's maximum height. */
export function useAutoResize(
  ref: RefObject<HTMLTextAreaElement | null>,
  value: string,
) {
  useLayoutEffect(() => {
    const area = ref.current;
    if (!area) return;
    // Empty: one line, so a long placeholder never makes the box grow.
    if (!value) {
      area.style.height = "";
      return;
    }
    area.style.height = "0px";
    area.style.height = `${Math.min(area.scrollHeight, config.composerMaxHeight)}px`;
  }, [ref, value]);
}

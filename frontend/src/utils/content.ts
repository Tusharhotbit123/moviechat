import type { StructuredBlock } from "@/types";
export const asText = (value: unknown, fallback = "") =>
  typeof value === "string" || typeof value === "number"
    ? String(value)
    : fallback;
export const makeId = () => crypto.randomUUID();
export const extractMovieIds = (blocks: StructuredBlock[]) =>
  blocks
    .flatMap((block) => {
      const data = block.data ?? block;
      if (data.id && ["movie", "poster", "trailer"].includes(block.type))
        return [data.id as string | number];
      if (Array.isArray(data.items))
        return data.items.flatMap((item) =>
          item && typeof item === "object" && "id" in item
            ? [(item as { id: string | number }).id]
            : [],
        );
      return [];
    })
    .slice(0, 30);

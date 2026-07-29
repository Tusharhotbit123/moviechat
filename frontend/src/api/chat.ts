import { authenticatedFetch } from "./client";
export async function streamChat(
  conversationId: string,
  message: string,
  onEvent: (event: string, data: Record<string, unknown>) => void,
  signal?: AbortSignal,
) {
  const response = await authenticatedFetch(
    `/chat/${conversationId}/stream`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message }),
      signal,
    },
  );
  if (!response.ok || !response.body)
    throw new Error(`Chat failed (${response.status})`);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let completed = false;
  while (true) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    const blocks = buffer.split("\n\n");
    buffer = blocks.pop() ?? "";
    for (const block of blocks) {
      const event = block.match(/^event:\s*(.+)$/m)?.[1];
      const raw = block.match(/^data:\s*(.+)$/m)?.[1];
      if (event && raw) {
        onEvent(event, JSON.parse(raw) as Record<string, unknown>);
        if (event === "done") completed = true;
      }
    }
    if (done) break;
  }
  if (!completed)
    throw new Error("Chat stream ended before the answer was completed");
}

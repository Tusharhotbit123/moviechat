import type { Request, Response } from 'express';
import { ChatService } from '@/services/chat';

export class ChatController {
  static async stream(req: Request, res: Response): Promise<void> {
    res.status(200).set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();
    const abort = new AbortController();
    // `IncomingMessage.close` can fire after the request body has been fully
    // consumed, while the SSE response is still being generated. Treat only an
    // aborted request or a closed response as a client disconnect.
    req.on('aborted', () => abort.abort());
    res.on('close', () => abort.abort());
    try {
      for await (const item of ChatService.respond(
        req.user!.id,
        String(req.params.conversationId),
        String(req.body.message),
      )) {
        if (abort.signal.aborted) break;
        res.write(`event: ${item.event}\ndata: ${JSON.stringify(item.data)}\n\n`);
      }
    } catch (error) {
      if (!res.writableEnded)
        res.write(
          `event: error\ndata: ${JSON.stringify({ message: error instanceof Error ? error.message : 'Stream failed' })}\n\n`,
        );
    } finally {
      res.end();
    }
  }
}

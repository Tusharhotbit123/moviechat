import type { Request, Response } from 'express';
import { PipelineTrace } from '@/logger';
import { ConversationManagerService } from '@/services/chat';

export class ChatController {
  static async stream(req: Request, res: Response): Promise<void> {
    const requestStartedAt = performance.now();
    PipelineTrace.start({
      httpMethod: req.method,
      route: req.originalUrl,
      clientIp: req.ip,
      rawUserQuery: String(req.body.message),
    });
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
    let finalResponse = '';
    let failed = false;
    try {
      for await (const item of ConversationManagerService.respond(
        req.user!.id,
        String(req.params.conversationId),
        String(req.body.message),
      )) {
        if (abort.signal.aborted) break;
        if (
          item.event === 'token'
          && typeof item.data === 'object'
          && item.data !== null
          && 'token' in item.data
          && typeof item.data.token === 'string'
        )
          finalResponse += item.data.token;
        res.write(`event: ${item.event}\ndata: ${JSON.stringify(item.data)}\n\n`);
      }
    } catch (error) {
      failed = true;
      PipelineTrace.failure('HTTP_STREAM', error, requestStartedAt);
      if (!res.writableEnded)
        res.write(
          `event: error\ndata: ${JSON.stringify({ message: error instanceof Error ? error.message : 'Stream failed' })}\n\n`,
        );
    } finally {
      if (!failed) PipelineTrace.complete(finalResponse, requestStartedAt);
      res.end();
    }
  }
}

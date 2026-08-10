import type { Request, Response } from 'express';
import { PipelineTrace } from '@/logger';
import { ConversationService } from '@/services/chat/conversation';
import { success } from '@/utils';

export class ConversationController {
  static async create(req: Request, res: Response) {
    return success(
      res,
      await ConversationService.create(req.user!.id, String(req.body.title)),
      201,
    );
  }

  static async list(req: Request, res: Response) {
    return success(
      res,
      await ConversationService.list(
        req.user!.id,
        Number(req.query.limit),
        req.query.cursor as string | undefined,
      ),
    );
  }

  static async get(req: Request, res: Response) {
    return success(
      res,
      await ConversationService.get(String(req.params.id), req.user!.id),
    );
  }

  static async archive(req: Request, res: Response) {
    await ConversationService.archive(String(req.params.id), req.user!.id);

    return success(res, { archived: true });
  }

  static async remove(req: Request, res: Response) {
    await ConversationService.remove(String(req.params.id), req.user!.id);

    return success(res, { deleted: true });
  }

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
      for await (const item of ConversationService.respond(
        req.user!.id,
        String(req.params.conversationId),
        String(req.body.message),
      )) {
        if (abort.signal.aborted) break;
        if (
          item.event === 'token' &&
          typeof item.data === 'object' &&
          item.data !== null &&
          'token' in item.data &&
          typeof item.data.token === 'string'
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

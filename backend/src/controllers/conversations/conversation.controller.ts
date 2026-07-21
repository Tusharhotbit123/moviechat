import type { Request, Response } from 'express';
import { ConversationService } from '@/services/conversations';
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
}

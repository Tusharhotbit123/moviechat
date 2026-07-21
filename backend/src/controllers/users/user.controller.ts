import type { Request, Response } from 'express';
import type { UpdateUserDto } from '@/dto/users';
import { UserService } from '@/services/users';
import { success } from '@/utils';

export class UserController {
  static async profile(req: Request, res: Response) {
    return success(res, await UserService.profile(req.user!.id));
  }

  static async update(req: Request, res: Response) {
    return success(
      res,
      await UserService.update(req.user!.id, req.body as UpdateUserDto),
    );
  }

  static async sessions(req: Request, res: Response) {
    return success(res, await UserService.sessions(req.user!.id));
  }
}

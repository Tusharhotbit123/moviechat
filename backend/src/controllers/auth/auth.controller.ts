import type { Request, Response } from 'express';
import { success } from '@/utils';
import type { LoginDto, RegisterDto } from '@/dto/auth';
import { AuthService } from '@/services/auth';

export class AuthController {
  private static requestMeta(req: Request) {
    const ipAddress = req.ip;
    const userAgent = req.get('user-agent');

    return { ...(ipAddress ? { ipAddress } : {}), ...(userAgent ? { userAgent } : {}) };
  }

  static async register(req: Request, res: Response) {
    const user = await AuthService.register(
      req.body as RegisterDto,
      AuthController.requestMeta(req),
    );

    return success(res, user, 201);
  }

  static async login(req: Request, res: Response) {
    const session = await AuthService.login(
      req.body as LoginDto,
      AuthController.requestMeta(req),
    );

    return success(res, session);
  }

  static async refresh(req: Request, res: Response) {
    const { refreshToken } = req.body as { refreshToken: string };

    return success(res, await AuthService.refresh(refreshToken));
  }

  static async logout(req: Request, res: Response) {
    const { allDevices } = req.body as { allDevices: boolean };
    await AuthService.logout(req.user!.id, req.user!.sessionId, allDevices);

    return success(res, { loggedOut: true });
  }
}

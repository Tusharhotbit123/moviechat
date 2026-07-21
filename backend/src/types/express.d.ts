import type { RoleName } from '@prisma/client';

declare global {
  namespace Express {
    interface Request {
      id: string;
    }
    interface User {
      id: string;
      email: string;
      sessionId: string;
      roles: RoleName[];
      permissions: string[];
    }
  }
}
export {};

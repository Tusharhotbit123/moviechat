import type { Request, Response } from 'express';

/** Liveness check: answers as long as the process is serving requests. */
export class HealthController {

  static live(_req: Request, res: Response): void {

    res.json({ status: 'ok' });

  }

}

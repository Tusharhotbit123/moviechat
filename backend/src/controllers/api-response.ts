import type { Response } from 'express';

export const success = <T>(
  res: Response,
  data: T,
  status = 200,
  meta?: Record<string, unknown>,
): Response =>
  res.status(status).json({ success: true, data, ...(meta ? { meta } : {}) });

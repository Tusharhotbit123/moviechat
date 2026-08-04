import type { RequestHandler } from 'express';
import { prisma } from '@/config';
import { logger } from '@/logger';

export const auditAdminMutation: RequestHandler = (req, res, next) => {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    next();

    return;
  }
  res.once('finish', () => {
    if (res.statusCode >= 400) return;
    void prisma.auditLog.create({
      data: {
        ...(req.user?.id ? { actor: { connect: { id: req.user.id } } } : {}),
        action: `ADMIN_${req.method}`,
        entityType: 'admin-route',
        entityId: Array.isArray(req.params.id)
          ? req.params.id[0] ?? null
          : req.params.id ?? null,
        ...(req.ip ? { ipAddress: req.ip } : {}),
        metadata: {
          requestId: req.id,
          route: req.path,
          statusCode: res.statusCode,
        },
      },
    }).catch((error) =>
      logger.error({ error, requestId: req.id }, 'Failed to persist admin audit event'),
    );
  });
  next();
};

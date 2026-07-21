import { Router } from 'express';
import multer from 'multer';
import { AdminController } from '@/controllers/admin';
import {
  adminPaginationSchema,
  enqueueJobSchema,
  jobIdSchema,
  liveSyncSchema,
  schedulerSchema,
} from '@/dto/admin';
import { validate } from '@/middleware';
import { authenticate, authorize } from '@/middleware/auth';
import { asyncHandler } from '@/utils';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { files: 1 },
  fileFilter: (_req, file, callback) =>
    callback(
      null,
      file.mimetype === 'text/csv' || file.originalname.toLowerCase().endsWith('.csv'),
    ),
});

export const adminRoutes = (): Router => {
  const router = Router();

  router.use(authenticate(), authorize('ADMIN', 'SUPER_ADMIN'));
  router.get(
    '/overview',
    asyncHandler((req, res) => AdminController.overview(req, res)),
  );
  router.post(
    '/jobs',
    validate({ body: enqueueJobSchema }),
    asyncHandler((req, res) => AdminController.enqueue(req, res)),
  );
  router.get(
    '/jobs',
    validate({ query: adminPaginationSchema }),
    asyncHandler((req, res) => AdminController.jobs(req, res)),
  );
  router.get(
    '/documents',
    validate({ query: adminPaginationSchema }),
    asyncHandler((req, res) => AdminController.documents(req, res)),
  );
  router.post(
    '/etl/import',
    upload.single('file'),
    asyncHandler((req, res) => AdminController.importCsv(req, res)),
  );
  router.post(
    '/etl/live-sync',
    validate({ body: liveSyncSchema }),
    asyncHandler((req, res) => AdminController.liveSync(req, res)),
  );
  router.get(
    '/etl/schedulers',
    asyncHandler((req, res) => AdminController.schedulers(req, res)),
  );
  router.put(
    '/etl/schedulers/tmdb',
    validate({ body: schedulerSchema }),
    asyncHandler((req, res) => AdminController.updateTmdbScheduler(req, res)),
  );
  router.post(
    '/jobs/:id/retry',
    validate({ params: jobIdSchema }),
    asyncHandler((req, res) => AdminController.retryJob(req, res)),
  );
  router.get(
    '/jobs/:id/logs',
    validate({ params: jobIdSchema }),
    asyncHandler((req, res) => AdminController.jobLogs(req, res)),
  );
  router.post(
    '/jobs/:id/pause',
    validate({ params: jobIdSchema }),
    asyncHandler((req, res) => AdminController.pauseJob(req, res)),
  );
  router.post(
    '/jobs/:id/resume',
    validate({ params: jobIdSchema }),
    asyncHandler((req, res) => AdminController.resumeJob(req, res)),
  );
  router.delete(
    '/jobs/:id',
    validate({ params: jobIdSchema }),
    asyncHandler((req, res) => AdminController.deleteJob(req, res)),
  );

  return router;
};

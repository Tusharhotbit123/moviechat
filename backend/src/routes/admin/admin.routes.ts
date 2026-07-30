import { Router } from 'express';
import multer from 'multer';
import { isAcceptedCsvFile, MAX_CSV_BYTES } from '@moviechat/csv-manifest';
import { AdminController } from '@/controllers/admin';
import { adminPaginationSchema, enqueueJobSchema, jobIdSchema } from '@/dto/admin';
import { knowledgeBaseUpload, validate } from '@/middleware';
import { authenticate, authorize } from '@/middleware/auth';
import { asyncHandler } from '@/utils';
import { BadRequestException } from '@/exceptions';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { files: 1, fileSize: MAX_CSV_BYTES },
  fileFilter: (_req, file, callback) =>
    isAcceptedCsvFile({ name: file.originalname, type: file.mimetype })
      ? callback(null, true)
      : callback(
          new BadRequestException(
            'File must have a .csv extension and a supported CSV MIME type',
          ),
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
    '/etl/history',
    asyncHandler((req, res) => AdminController.ingestionHistory(req, res)),
  );
  router.get(
    '/etl/jobs',
    validate({ query: adminPaginationSchema }),
    asyncHandler((req, res) => AdminController.ingestionJobs(req, res)),
  );
  router.post(
    '/etl/jobs/start',
    upload.single('file'),
    asyncHandler((req, res) => AdminController.importCsv(req, res)),
  );
  router.get(
    '/etl/jobs/:id',
    validate({ params: jobIdSchema }),
    asyncHandler((req, res) => AdminController.ingestionJob(req, res)),
  );
  router.post(
    '/etl/jobs/:id/pause',
    validate({ params: jobIdSchema }),
    asyncHandler((req, res) => AdminController.pauseJob(req, res)),
  );
  router.post(
    '/etl/jobs/:id/resume',
    validate({ params: jobIdSchema }),
    asyncHandler((req, res) => AdminController.resumeJob(req, res)),
  );
  router.post(
    '/etl/jobs/:id/cancel',
    validate({ params: jobIdSchema }),
    asyncHandler((req, res) => AdminController.cancelIngestionJob(req, res)),
  );
  router.delete(
    '/etl/jobs/:id',
    validate({ params: jobIdSchema }),
    asyncHandler((req, res) => AdminController.deleteIngestionJob(req, res)),
  );
  router.get(
    '/knowledge-base/transfers',
    asyncHandler((req, res) => AdminController.knowledgeBaseTransfers(req, res)),
  );
  router.post(
    '/knowledge-base/export',
    asyncHandler((req, res) => AdminController.exportKnowledgeBase(req, res)),
  );
  router.post(
    '/knowledge-base/import',
    knowledgeBaseUpload.single('file'),
    asyncHandler((req, res) => AdminController.importKnowledgeBase(req, res)),
  );
  router.get(
    '/knowledge-base/exports/:id/download',
    validate({ params: jobIdSchema }),
    asyncHandler((req, res) => AdminController.downloadKnowledgeBaseExport(req, res)),
  );
  router.get(
    '/knowledge-base/transfers/:id',
    validate({ params: jobIdSchema }),
    asyncHandler((req, res) => AdminController.knowledgeBaseTransfer(req, res)),
  );
  router.delete(
    '/knowledge-base/transfers/:id',
    validate({ params: jobIdSchema }),
    asyncHandler((req, res) => AdminController.deleteKnowledgeBaseTransfer(req, res)),
  );
  router.get(
    '/etl/cache-status',
    asyncHandler((req, res) => AdminController.cacheStatus(req, res)),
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
    '/jobs/:id/retry',
    validate({ params: jobIdSchema }),
    asyncHandler((req, res) => AdminController.retryJob(req, res)),
  );
  router.get(
    '/jobs/:id/logs',
    validate({ params: jobIdSchema }),
    asyncHandler((req, res) => AdminController.jobLogs(req, res)),
  );
  router.get(
    '/jobs/:id/logs/download',
    validate({ params: jobIdSchema }),
    asyncHandler((req, res) => AdminController.downloadJobLogs(req, res)),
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

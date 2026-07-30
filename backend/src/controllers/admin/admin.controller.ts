import type { Request, Response } from 'express';
import {
  csvMappingSchema,
  knowledgeBaseImportSchema,
  type CsvMappingDto,
  type EnqueueJobDto,
  type LiveSyncDto,
  type SchedulerDto,
} from '@/dto/admin';
import { BadRequestException } from '@/exceptions';
import { AdminService } from '@/services/admin';
import { IngestionJobService } from '@/services/admin';
import { KnowledgeBaseTransferService } from '@/services/admin';
import { success } from '@/utils';

export class AdminController {
  static async enqueue(req: Request, res: Response) {
    return success(res, await AdminService.enqueue(req.body as EnqueueJobDto), 202);
  }

  static async overview(_req: Request, res: Response) {
    return success(res, await AdminService.overview());
  }

  static async jobs(req: Request, res: Response) {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
    const result = await AdminService.jobs(page, limit);

    return success(res, result.items, 200, { page, limit, total: result.total });
  }

  static async documents(req: Request, res: Response) {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
    const result = await AdminService.documents(page, limit);

    return success(res, result.items, 200, { page, limit, total: result.total });
  }

  static async importCsv(req: Request, res: Response) {
    if (!req.file) throw new BadRequestException('A CSV file is required');

    let mapping: CsvMappingDto = {};
    if (req.body.mapping) {
      try {
        mapping = csvMappingSchema.parse(JSON.parse(String(req.body.mapping)));
      } catch {
        throw new BadRequestException('Mapping must be valid JSON with column names');
      }
    }

    if (!req.user) throw new BadRequestException('Authenticated admin is required');

    return success(
      res,
      await AdminService.importCsv(req.file, mapping, req.user.id),
      202,
    );
  }

  static async liveSync(req: Request, res: Response) {
    return success(res, await AdminService.liveSync(req.body as LiveSyncDto), 202);
  }

  static async schedulers(_req: Request, res: Response) {
    return success(res, await AdminService.schedulers());
  }

  static async updateTmdbScheduler(req: Request, res: Response) {
    return success(res, await AdminService.updateTmdbScheduler(req.body as SchedulerDto));
  }

  static async retryJob(req: Request, res: Response) {
    const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    if (!id) throw new BadRequestException('Job ID is required');

    return success(res, await AdminService.retryJob(id), 202);
  }

  static async jobLogs(req: Request, res: Response) {
    const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    if (!id) throw new BadRequestException('Job ID is required');

    return success(res, await AdminService.jobLogs(id));
  }

  static async downloadJobLogs(req: Request, res: Response) {
    const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    if (!id) throw new BadRequestException('Job ID is required');
    const result = await AdminService.jobLogs(id);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="wikipedia-ingestion-${id}.log"`,
    );

    return res.send(result.logs.join('\n'));
  }

  static async ingestionHistory(_req: Request, res: Response) {
    return success(res, await AdminService.ingestionHistory());
  }

  static async cacheStatus(_req: Request, res: Response) {
    return success(res, await AdminService.cacheStatus());
  }

  static async pauseJob(req: Request, res: Response) {
    const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    if (!id) throw new BadRequestException('Job ID is required');

    return success(res, await AdminService.pauseJob(id));
  }

  static async resumeJob(req: Request, res: Response) {
    const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    if (!id) throw new BadRequestException('Job ID is required');

    return success(res, await AdminService.resumeJob(id));
  }

  static async deleteJob(req: Request, res: Response) {
    const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    if (!id) throw new BadRequestException('Job ID is required');

    return success(res, await AdminService.deleteJob(id));
  }

  static async ingestionJobs(req: Request, res: Response) {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    const result = await IngestionJobService.list(page, limit);

    return success(res, result.items, 200, { page, limit, total: result.total });
  }

  static async ingestionJob(req: Request, res: Response) {
    const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    if (!id) throw new BadRequestException('Job ID is required');

    return success(res, await IngestionJobService.get(id));
  }

  static async cancelIngestionJob(req: Request, res: Response) {
    const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    if (!id) throw new BadRequestException('Job ID is required');

    return success(res, await IngestionJobService.cancel(id), 202);
  }

  static async deleteIngestionJob(req: Request, res: Response) {
    const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    if (!id) throw new BadRequestException('Job ID is required');

    return success(res, await IngestionJobService.delete(id));
  }

  static async knowledgeBaseTransfers(_req: Request, res: Response) {
    return success(res, await KnowledgeBaseTransferService.list());
  }

  static async knowledgeBaseTransfer(req: Request, res: Response) {
    const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    if (!id) throw new BadRequestException('Transfer ID is required');

    return success(res, await KnowledgeBaseTransferService.get(id));
  }

  static async deleteKnowledgeBaseTransfer(req: Request, res: Response) {
    const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    if (!id) throw new BadRequestException('Transfer ID is required');

    return success(res, await KnowledgeBaseTransferService.delete(id));
  }

  static async exportKnowledgeBase(req: Request, res: Response) {
    if (!req.user) throw new BadRequestException('Authenticated admin is required');

    return success(res, await KnowledgeBaseTransferService.startExport(req.user.id), 202);
  }

  static async importKnowledgeBase(req: Request, res: Response) {
    if (!req.file) throw new BadRequestException('A PostgreSQL archive is required');
    if (!req.user) {
      const { promises: fs } = await import('node:fs');
      await fs.rm(req.file.path, { force: true });
      throw new BadRequestException('Authenticated admin is required');
    }
    const parsed = knowledgeBaseImportSchema.safeParse(req.body);
    if (!parsed.success) {
      const { promises: fs } = await import('node:fs');
      await fs.rm(req.file.path, { force: true });
      throw new BadRequestException('Import mode must be REPLACE or MERGE');
    }

    return success(
      res,
      await KnowledgeBaseTransferService.startImport(
        req.file.path,
        req.file.originalname,
        parsed.data.mode,
        req.user.id,
      ),
      202,
    );
  }

  static async downloadKnowledgeBaseExport(req: Request, res: Response) {
    const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    if (!id) throw new BadRequestException('Transfer ID is required');
    const archive = await KnowledgeBaseTransferService.download(id);

    return res.download(archive.path, archive.fileName);
  }
}

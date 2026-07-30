import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { env } from '@/config/env.js';
import { BadRequestException } from '@/exceptions';

const storageRoot = path.resolve(env.KB_TRANSFER_STORAGE_PATH);

export const knowledgeBaseUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, callback) => {
      const destination = path.join(storageRoot, 'incoming');
      void fs
        .mkdir(destination, { recursive: true, mode: 0o750 })
        .then(() => callback(null, destination))
        .catch((error: unknown) =>
          callback(
            error instanceof Error ? error : new Error(String(error)),
            destination,
          ),
        );
    },
    filename: (_req, _file, callback) => callback(null, `${randomUUID()}.upload`),
  }),
  limits: { files: 1, fileSize: env.KB_TRANSFER_MAX_BYTES },
  fileFilter: (_req, file, callback) =>
    /\.(?:dump|backup)$/iu.test(file.originalname)
      ? callback(null, true)
      : callback(
          new BadRequestException('Import file must have a .dump or .backup extension'),
        ),
});

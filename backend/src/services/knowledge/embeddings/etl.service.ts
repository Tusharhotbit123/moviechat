import { BadRequestException } from '@/config/errors';
import {
  WikipediaService,
  type IngestionCheckpointResult,
  type IngestionEvent,
  type IngestionRunResult,
} from '@/services/knowledge/wikipedia';

/** Entry point retained for queue compatibility. CSV movie manifests are the only ingestion input. */
export class EtlService {
  static ingest(
    type: string,
    input: unknown,
    progress?: (processed: number, total: number) => Promise<void>,
    log?: (message: string) => Promise<void>,
    event?: (value: IngestionEvent) => Promise<void>,
    checkpoint?: () => Promise<IngestionCheckpointResult>,
  ): Promise<IngestionRunResult> {
    if (type !== 'csv')
      throw new BadRequestException('Only movie CSV ingestion is supported');

    return WikipediaService.ingest(input, progress, log, event, checkpoint);
  }
}

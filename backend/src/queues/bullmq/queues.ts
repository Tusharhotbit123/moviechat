import { Queue } from 'bullmq';
import { bullConnection } from '@/config';
import { QUEUES } from '@/constants';

const defaults = {
  attempts: 5,
  backoff: { type: 'exponential' as const, delay: 2000 },
  removeOnComplete: { count: 1000 },
  removeOnFail: { count: 5000 },
};
export const queues = Object.fromEntries(
  Object.entries(QUEUES).map(([key, name]) => [
    key,
    new Queue(name, { connection: bullConnection, defaultJobOptions: defaults }),
  ]),
) as Record<keyof typeof QUEUES, Queue>;

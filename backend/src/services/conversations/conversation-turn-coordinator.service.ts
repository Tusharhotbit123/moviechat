import { randomUUID } from 'node:crypto';
import { redis } from '@/config';

const LOCK_TTL_MS = 120_000;
const WAIT_TIMEOUT_MS = 125_000;
const POLL_MS = 50;

const releaseScript = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
end
return 0`;
const renewScript = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("pexpire", KEYS[1], ARGV[2])
end
return 0`;

export class ConversationTurnCoordinator {
  static async acquire(conversationId: string): Promise<() => Promise<void>> {
    if (process.env.NODE_ENV === 'test') return async () => undefined;

    const key = `conversation-turn:${conversationId}`;
    const token = randomUUID();
    const deadline = Date.now() + WAIT_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const acquired = await redis.set(key, token, 'PX', LOCK_TTL_MS, 'NX');
      if (acquired === 'OK') {
        const heartbeat = setInterval(() => {
          void redis.eval(renewScript, 1, key, token, String(LOCK_TTL_MS));
        }, LOCK_TTL_MS / 3);
        heartbeat.unref();

        return async () => {
          clearInterval(heartbeat);
          await redis.eval(releaseScript, 1, key, token);
        };
      }
      await new Promise<void>((resolve) => setTimeout(resolve, POLL_MS));
    }
    throw new Error('Conversation already has an active turn');
  }
}

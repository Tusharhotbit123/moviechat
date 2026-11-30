import { AsyncLocalStorage } from 'node:async_hooks';

export type RequestLogContext = Readonly<{
  requestId: string;
  requestStartedAt: number;
  chatRequest?: boolean;
}>;

const requestLogStorage = new AsyncLocalStorage<RequestLogContext>();

export const runWithRequestLogContext = <T>(
  context: RequestLogContext,
  callback: () => T,
): T => requestLogStorage.run(context, callback);

export const getRequestLogContext = (): RequestLogContext | undefined =>
  requestLogStorage.getStore();

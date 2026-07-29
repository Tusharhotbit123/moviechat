import { InternalServerException } from '@/exceptions';

export const providerError = (
  provider: string,
  operation: string,
  error: unknown,
): InternalServerException =>
  new InternalServerException(
    `${provider} ${operation} failed: ${
      error instanceof Error ? error.message : 'unknown provider error'
    }`,
  );

export type ProviderHttpError = Error & {
  status?: number;
  timedOut: boolean;
};

export const providerHttpError = (
  message: string,
  status?: number,
  timedOut = false,
): ProviderHttpError =>
  Object.assign(new Error(message), {
    name: 'ProviderHttpError',
    ...(status !== undefined ? { status } : {}),
    timedOut,
  });

export const isProviderHttpError = (error: unknown): error is ProviderHttpError =>
  error instanceof Error && error.name === 'ProviderHttpError';

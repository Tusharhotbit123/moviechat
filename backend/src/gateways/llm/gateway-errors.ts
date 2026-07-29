import { InternalServerException, QueryPlannerError } from '@/exceptions';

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

export const plannerProviderError = (
  provider: string,
  error: unknown,
): QueryPlannerError => {
  const cause = isProviderHttpError(error) ? error : undefined;
  const retryable = cause?.status === 429 || (cause?.status !== undefined && cause.status >= 500);

  return new QueryPlannerError(
    cause?.timedOut
      ? 'PLANNER_TIMEOUT'
      : cause?.status !== undefined
        ? 'PLANNER_HTTP_ERROR'
        : 'PLANNER_NETWORK_ERROR',
    cause?.timedOut
      ? `${provider} planner timed out`
      : cause?.status !== undefined
        ? `${provider} planner request failed with status ${cause.status}`
        : `${provider} planner network failure`,
    retryable,
    { cause: error },
  );
};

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

export class HttpException extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
    public readonly code: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = new.target.name;
  }
}
export class BadRequestException extends HttpException {
  constructor(message = 'Bad request', details?: unknown) {
    super(400, message, 'BAD_REQUEST', details);
  }
}
export class UnauthorizedException extends HttpException {
  constructor(message = 'Unauthorized') {
    super(401, message, 'UNAUTHORIZED');
  }
}
export class ForbiddenException extends HttpException {
  constructor(message = 'Forbidden') {
    super(403, message, 'FORBIDDEN');
  }
}
export class NotFoundException extends HttpException {
  constructor(message = 'Resource not found') {
    super(404, message, 'NOT_FOUND');
  }
}
export class ConflictException extends HttpException {
  constructor(message = 'Conflict') {
    super(409, message, 'CONFLICT');
  }
}
export class ValidationException extends HttpException {
  constructor(details: unknown) {
    super(422, 'Validation failed', 'VALIDATION_ERROR', details);
  }
}
export class InternalServerException extends HttpException {
  constructor(message = 'Internal server error') {
    super(500, message, 'INTERNAL_ERROR');
  }
}

export type QueryPlannerErrorCode =
  | 'PLANNER_NETWORK_ERROR'
  | 'PLANNER_TIMEOUT'
  | 'PLANNER_HTTP_ERROR'
  | 'PLANNER_PROMPT_RENDER_ERROR'
  | 'PLANNER_MALFORMED_RESPONSE';

export class QueryPlannerError extends Error {
  constructor(
    public readonly code: QueryPlannerErrorCode,
    message: string,
    public readonly retryable: boolean,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'QueryPlannerError';
  }
}

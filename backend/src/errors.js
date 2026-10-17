import { redact } from './logger.js';

/** An error that is safe to show to the user (never contains secrets). */
export class AppError extends Error {
  constructor(code, message, { status = 500, details, retryable = false } = {}) {
    super(redact(message));
    this.name = 'AppError';
    this.code = code;
    this.status = status;
    this.details = details;
    this.retryable = retryable;
  }
}

export class ValidationError extends AppError {
  constructor(message, details) {
    super('validation_error', message, { status: 400, details });
    this.name = 'ValidationError';
  }
}

/**
 * Failure talking to an LLM provider. `kind` separates the cases the spec cares about:
 * auth | quota | rate_limit | network | timeout | server | invalid_response | bad_request | config
 */
export class LlmError extends Error {
  constructor(kind, message, { provider, model, status, retryAfterMs, retryable, cause } = {}) {
    super(redact(message));
    this.name = 'LlmError';
    this.kind = kind;
    this.provider = provider;
    this.model = model;
    this.status = status;
    this.retryAfterMs = retryAfterMs;
    // Timeouts are deliberately NOT retryable on the same provider: the request may
    // already have succeeded, and a blind retry could duplicate work (and cost).
    this.retryable = retryable ?? ['rate_limit', 'server', 'network'].includes(kind);
    if (cause) this.cause = cause;
  }
}

/** A per-task or per-provider budget stopped the request before any call was made. */
export class BudgetError extends AppError {
  constructor(code, message, details) {
    super(code, message, { status: 429, details });
    this.name = 'BudgetError';
  }
}

export class AllProvidersFailedError extends AppError {
  constructor(task, attempts) {
    const tried = attempts.filter((a) => !a.skipped).length;
    super(
      'all_providers_unavailable',
      `No LLM provider could complete the "${task}" request (${tried} tried, ${attempts.length - tried} skipped). Your input was kept; try again shortly.`,
      { status: 503, retryable: true, details: { task, attempts } },
    );
    this.name = 'AllProvidersFailedError';
    this.attempts = attempts;
  }
}

export class GitHubError extends Error {
  /** kind: auth | rate_limit | not_found | validation | network | timeout | server | invalid_response */
  constructor(kind, message, { status, resetAt, retryAfterMs } = {}) {
    super(redact(message));
    this.name = 'GitHubError';
    this.kind = kind;
    this.status = status;
    this.resetAt = resetAt;
    this.retryAfterMs = retryAfterMs;
  }
}

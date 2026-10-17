/**
 * Per-provider circuit breaker so a failing provider is skipped instead of hammered.
 *
 *  closed    -> normal. Consecutive provider-level failures are counted.
 *  open      -> skipped until `openUntil`.
 *  half_open -> after the cooldown, exactly one probe request is allowed through.
 *
 * Error kinds open the breaker differently:
 *  auth        -> opens for a long time (a bad key will not fix itself)
 *  quota       -> opens until the provider said it resets (or 1h)
 *  rate_limit  -> opens for the retry-after window (default 30s)
 *  others      -> open only after `failureThreshold` consecutive failures
 *  bad_request / invalid_response never count: those are about this request, not the provider's health.
 */
export class CircuitBreaker {
  constructor({ failureThreshold = 3, cooldownMs = 60_000, authCooldownMs = 30 * 60_000, quotaDefaultMs = 60 * 60_000, now = () => Date.now() } = {}) {
    this.cfg = { failureThreshold, cooldownMs, authCooldownMs, quotaDefaultMs };
    this.now = now;
    this.states = new Map();
  }

  #s(id) {
    if (!this.states.has(id)) this.states.set(id, { state: 'closed', failures: 0, openUntil: 0, probing: false, lastError: null, trips: 0 });
    return this.states.get(id);
  }

  /** May a request go to this provider right now? In half-open state only one probe is admitted. */
  canRequest(id) {
    const s = this.#s(id);
    if (s.state === 'closed') return true;
    if (s.state === 'open') {
      if (this.now() < s.openUntil) return false;
      s.state = 'half_open';
      s.probing = false;
    }
    if (s.state === 'half_open') {
      if (s.probing) return false;
      s.probing = true;
      return true;
    }
    return true;
  }

  /** Give back a half-open probe slot when the request was skipped locally before being sent. */
  releaseProbe(id) {
    this.#s(id).probing = false;
  }

  onSuccess(id) {
    const s = this.#s(id);
    s.state = 'closed';
    s.failures = 0;
    s.probing = false;
    s.openUntil = 0;
  }

  onFailure(id, err) {
    const s = this.#s(id);
    s.lastError = { kind: err.kind, at: this.now() };
    s.probing = false;
    if (['bad_request', 'invalid_response', 'config', 'aborted'].includes(err.kind)) return;

    let openFor = 0;
    if (err.kind === 'auth') openFor = this.cfg.authCooldownMs;
    else if (err.kind === 'quota') openFor = err.retryAfterMs ?? this.cfg.quotaDefaultMs;
    else if (err.kind === 'rate_limit') openFor = err.retryAfterMs ?? 30_000;
    else {
      s.failures += 1;
      if (s.state === 'half_open' || s.failures >= this.cfg.failureThreshold) openFor = this.cfg.cooldownMs * (s.state === 'half_open' ? 2 : 1);
    }
    if (openFor > 0) {
      s.state = 'open';
      s.openUntil = this.now() + openFor;
      s.trips += 1;
    }
  }

  snapshot(id) {
    const s = this.#s(id);
    const open = s.state === 'open' && this.now() < s.openUntil;
    return {
      state: open ? 'open' : s.state === 'open' ? 'half_open' : s.state,
      openUntil: open ? new Date(s.openUntil).toISOString() : null,
      consecutiveFailures: s.failures,
      trips: s.trips,
      lastError: s.lastError ? { kind: s.lastError.kind, at: new Date(s.lastError.at).toISOString() } : null,
    };
  }

  reset(id) {
    this.states.delete(id);
  }
}

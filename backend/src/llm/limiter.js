/**
 * Local sliding-window throttle that keeps us under a provider's published RPM and TPM,
 * so we avoid paying for avoidable 429s. Limits come from config; unknown limits are not enforced.
 */
export class LocalLimiter {
  constructor({ now = () => Date.now() } = {}) {
    this.now = now;
    this.windows = new Map(); // provider -> [{ts, tokens}]
  }

  #prune(id) {
    const cutoff = this.now() - 60_000;
    const w = (this.windows.get(id) ?? []).filter((e) => e.ts > cutoff);
    this.windows.set(id, w);
    return w;
  }

  /** @returns {{ok:true}|{ok:false, waitMs:number, reason:'rpm'|'tpm'}} */
  check(id, limits, tokens) {
    const w = this.#prune(id);
    const now = this.now();
    if (limits?.rpm && w.length >= limits.rpm) {
      return { ok: false, reason: 'rpm', waitMs: Math.max(1, w[0].ts + 60_000 - now) };
    }
    if (limits?.tpm) {
      let used = w.reduce((n, e) => n + e.tokens, 0);
      if (used + tokens > limits.tpm) {
        let wait = 0;
        for (const e of w) {
          used -= e.tokens;
          wait = e.ts + 60_000 - now;
          if (used + tokens <= limits.tpm) break;
        }
        return { ok: false, reason: 'tpm', waitMs: Math.max(1, wait) };
      }
    }
    return { ok: true };
  }

  /** Reserve capacity at send time so concurrent in-flight requests are counted. */
  record(id, tokens) {
    this.#prune(id).push({ ts: this.now(), tokens });
  }

  usage(id) {
    const w = this.#prune(id);
    return { requestsLastMinute: w.length, tokensLastMinute: w.reduce((n, e) => n + e.tokens, 0) };
  }
}

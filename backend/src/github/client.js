import { sha256 } from '../cache.js';
import { GitHubError } from '../errors.js';

const API = 'https://api.github.com';
const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Rate-limit-aware GitHub REST client, designed to spend as few requests as possible.
 *
 *  1. Fresh cache hit      -> no request at all.
 *  2. Stale entry + ETag   -> conditional request; a 304 is free when authenticated (GitHub docs).
 *  3. Real request         -> sent serially (GitHub asks for this to avoid secondary limits).
 *  4. Rate limited / down  -> serve the stale cache entry if there is one, flagged as such.
 *
 * Rate-limit state is read from the response headers of real requests, so tracking it costs nothing.
 */
export class GitHubClient {
  constructor({ config, cache, usage, fetchImpl = globalThis.fetch, now = () => Date.now(), sleep = defaultSleep }) {
    this.cfg = config.github;
    this.cache = cache;
    this.usage = usage;
    this.fetch = fetchImpl;
    this.now = now;
    this.sleep = sleep;
    this.rate = {}; // resource -> { limit, remaining, resetAt, updatedAt }
    this.blockedUntil = 0; // secondary rate limit / abuse backoff
    this.lastError = null;
    this.lastNetworkAt = 0;
    this.chain = Promise.resolve(); // serial network queue
    this.lastSearchAt = 0;
    this.stats = { network: 0, cache: 0, revalidated: 0, staleServed: 0 };
  }

  get authenticated() {
    return Boolean(this.cfg.token);
  }

  /** Minimum gap between search calls: 30/min authenticated, 10/min unauthenticated (GitHub docs), with a small margin. */
  get searchIntervalMs() {
    return this.authenticated ? 2100 : 6500;
  }

  /**
   * @param {string} path e.g. '/search/repositories'
   * @param {{params?:object, ttlMs:number, kind:string, resource?:'core'|'search', accept?:string, raw?:boolean}} opts
   * @returns {Promise<{data:any, source:'network'|'cache'|'revalidated'|'stale-cache', stale:boolean, fetchedAt:number}>}
   */
  async request(path, { params = {}, ttlMs, kind, resource = 'core', accept = 'application/vnd.github+json', raw = false }) {
    const url = new URL(path, API);
    for (const k of Object.keys(params).sort()) {
      if (params[k] !== undefined && params[k] !== null) url.searchParams.set(k, String(params[k]));
    }
    const key = `gh:${sha256(`${accept}|${url.toString()}`)}`;

    const cached = this.cache.get(key);
    if (cached && !cached.stale) {
      this.stats.cache += 1;
      this.#log({ kind, resource, ok: true, cached: true });
      return { data: cached.value, source: 'cache', stale: false, fetchedAt: cached.createdAt };
    }

    // Identical concurrent requests share one network call.
    return this.cache.singleFlight(key, () => this.#networkOrStale({ url, key, cached, ttlMs, kind, resource, accept, raw }));
  }

  async #networkOrStale({ url, key, cached, ttlMs, kind, resource, accept, raw }) {
    const blocked = this.#blockReason(resource);
    if (blocked) return this.#staleOrThrow(cached, blocked, kind, resource);

    try {
      const result = await this.#enqueue(() => this.#fetchOnce({ url, key, cached, ttlMs, kind, resource, accept, raw }));
      return result;
    } catch (err) {
      if (err instanceof GitHubError && ['rate_limit', 'network', 'timeout', 'server'].includes(err.kind)) {
        return this.#staleOrThrow(cached, err, kind, resource);
      }
      throw err;
    }
  }

  #staleOrThrow(cached, err, kind, resource) {
    if (cached) {
      this.stats.staleServed += 1;
      this.#log({ kind, resource, ok: true, cached: true, detail: `stale-served:${err.kind}` });
      return { data: cached.value, source: 'stale-cache', stale: true, fetchedAt: cached.createdAt, reason: err.kind };
    }
    throw err;
  }

  /** Why we should not even try the network right now (or null). */
  #blockReason(resource) {
    const now = this.now();
    if (now < this.blockedUntil) {
      return new GitHubError('rate_limit', 'GitHub asked us to slow down (secondary rate limit). Waiting before trying again.', {
        resetAt: this.blockedUntil,
        retryAfterMs: this.blockedUntil - now,
      });
    }
    const r = this.rate[resource];
    if (r && r.resetAt > now) {
      const floor = resource === 'core' ? this.cfg.minRemaining : 0;
      if (r.remaining <= floor) {
        return new GitHubError('rate_limit', `GitHub ${resource} rate limit nearly exhausted (${r.remaining}/${r.limit}). Resets at ${new Date(r.resetAt).toISOString()}.`, {
          resetAt: r.resetAt,
          retryAfterMs: r.resetAt - now,
        });
      }
    }
    return null;
  }

  #enqueue(fn) {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => {});
    return run;
  }

  async #fetchOnce({ url, key, cached, ttlMs, kind, resource, accept, raw }) {
    // Re-check inside the queue: an earlier queued call may have exhausted the limit.
    const blocked = this.#blockReason(resource);
    if (blocked) throw blocked;

    if (resource === 'search') {
      const wait = this.lastSearchAt + this.searchIntervalMs - this.now();
      if (wait > 0) await this.sleep(wait);
      this.lastSearchAt = this.now();
    }

    const headers = {
      Accept: accept,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'innovation-workspace/0.1',
    };
    if (this.cfg.token) headers.Authorization = `Bearer ${this.cfg.token}`;
    if (cached?.etag) headers['If-None-Match'] = cached.etag;

    const started = this.now();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.cfg.timeoutMs);
    let res;
    try {
      this.stats.network += 1;
      res = await this.fetch(url, { headers, signal: ctrl.signal });
    } catch (e) {
      const isTimeout = e?.name === 'AbortError';
      const err = new GitHubError(isTimeout ? 'timeout' : 'network', isTimeout ? 'GitHub request timed out.' : 'Could not reach GitHub.');
      this.lastError = { kind: err.kind, at: this.now() };
      this.#log({ kind, resource, ok: false, errorKind: err.kind, latencyMs: this.now() - started });
      throw err;
    } finally {
      clearTimeout(timer);
    }

    this.#readRateHeaders(res.headers, resource);
    const latencyMs = this.now() - started;

    if (res.status === 304 && cached) {
      this.cache.touch(key, ttlMs);
      this.stats.revalidated += 1;
      this.#log({ kind, resource, ok: true, latencyMs, detail: '304-revalidated' });
      return { data: cached.value, source: 'revalidated', stale: false, fetchedAt: this.now() };
    }

    if (res.ok) {
      let data;
      try {
        data = raw ? await res.text() : await res.json();
      } catch {
        const err = new GitHubError('invalid_response', 'GitHub returned a response that could not be parsed.', { status: res.status });
        this.#log({ kind, resource, ok: false, errorKind: err.kind, latencyMs });
        throw err;
      }
      this.cache.set(key, data, { ttlMs, kind: `github:${kind}`, etag: res.headers.get('etag') });
      this.#log({ kind, resource, ok: true, latencyMs });
      return { data, source: 'network', stale: false, fetchedAt: this.now() };
    }

    const err = await this.#classify(res);
    this.lastError = { kind: err.kind, at: this.now() };
    this.#log({ kind, resource, ok: false, errorKind: err.kind, latencyMs, detail: `status:${res.status}` });
    throw err;
  }

  async #classify(res) {
    let message = '';
    try {
      const body = await res.json();
      message = typeof body?.message === 'string' ? body.message : '';
    } catch {
      /* ignore */
    }
    const status = res.status;
    const remaining = res.headers.get('x-ratelimit-remaining');
    const retryAfter = Number(res.headers.get('retry-after'));
    const reset = Number(res.headers.get('x-ratelimit-reset'));

    if (status === 401) {
      return new GitHubError('auth', 'GitHub rejected the token (401). Check WORKSPACE_GITHUB_TOKEN in .env.', { status });
    }
    if (status === 403 || status === 429) {
      const primary = remaining === '0';
      const secondary = /secondary|abuse|too many requests/i.test(message) || Number.isFinite(retryAfter);
      if (primary || secondary || status === 429) {
        let waitMs;
        if (Number.isFinite(retryAfter) && retryAfter > 0) waitMs = retryAfter * 1000;
        else if (primary && Number.isFinite(reset)) waitMs = Math.max(0, reset * 1000 - this.now());
        else waitMs = 60_000; // GitHub docs: wait at least one minute when no headers are present
        this.blockedUntil = this.now() + waitMs;
        return new GitHubError('rate_limit', `GitHub rate limit hit (${primary ? 'primary' : 'secondary'}). Retry after ${Math.ceil(waitMs / 1000)}s.`, {
          status,
          resetAt: this.blockedUntil,
          retryAfterMs: waitMs,
        });
      }
      return new GitHubError('auth', `GitHub denied access (403): ${message.slice(0, 120)}`, { status });
    }
    if (status === 404) return new GitHubError('not_found', 'Not found. The repository may be private, renamed, or deleted.', { status });
    if (status === 422) return new GitHubError('validation', `GitHub rejected the search query: ${message.slice(0, 160)}`, { status });
    if (status >= 500) return new GitHubError('server', `GitHub returned ${status}.`, { status });
    return new GitHubError('invalid_response', `Unexpected GitHub status ${status}.`, { status });
  }

  #readRateHeaders(headers, fallbackResource) {
    const limit = Number(headers.get('x-ratelimit-limit'));
    const remaining = Number(headers.get('x-ratelimit-remaining'));
    const reset = Number(headers.get('x-ratelimit-reset'));
    if (!Number.isFinite(limit) || !Number.isFinite(remaining)) return;
    const resource = headers.get('x-ratelimit-resource') || fallbackResource;
    this.rate[resource] = {
      limit,
      remaining,
      resetAt: Number.isFinite(reset) ? reset * 1000 : 0,
      updatedAt: this.now(),
    };
  }

  #log({ kind, resource, ok, errorKind, latencyMs, cached = false, detail }) {
    this.usage?.record({ kind: 'github', task: kind, provider: 'github', model: resource, ok, errorKind, latencyMs, cached, detail });
  }

  /** Snapshot for the Settings / health screens. Costs no requests. */
  status() {
    const now = this.now();
    const resources = Object.fromEntries(
      Object.entries(this.rate).map(([name, r]) => [
        name,
        { limit: r.limit, remaining: r.remaining, resetsAt: r.resetAt ? new Date(r.resetAt).toISOString() : null, observedAt: new Date(r.updatedAt).toISOString() },
      ]),
    );
    return {
      tokenConfigured: this.authenticated,
      searchIntervalMs: this.searchIntervalMs,
      blockedUntil: this.blockedUntil > now ? new Date(this.blockedUntil).toISOString() : null,
      resources,
      lastError: this.lastError ? { kind: this.lastError.kind, at: new Date(this.lastError.at).toISOString() } : null,
      requests: { ...this.stats },
    };
  }

  /**
   * Explicit, user-triggered connectivity check (Settings > Refresh GitHub status).
   * GitHub's docs do not say whether /rate_limit is free, so this is never called automatically.
   */
  async probe() {
    const res = await this.#enqueue(async () => {
      const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'innovation-workspace/0.1', 'X-GitHub-Api-Version': '2022-11-28' };
      if (this.cfg.token) headers.Authorization = `Bearer ${this.cfg.token}`;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), this.cfg.timeoutMs);
      try {
        return await this.fetch(`${API}/rate_limit`, { headers, signal: ctrl.signal });
      } finally {
        clearTimeout(timer);
      }
    });
    if (res.status === 401) throw new GitHubError('auth', 'GitHub rejected the token (401). Check WORKSPACE_GITHUB_TOKEN in .env.', { status: 401 });
    if (!res.ok) throw new GitHubError('server', `GitHub returned ${res.status}.`, { status: res.status });
    const body = await res.json();
    for (const [name, r] of Object.entries(body.resources ?? {})) {
      this.rate[name] = { limit: r.limit, remaining: r.remaining, resetAt: r.reset * 1000, updatedAt: this.now() };
    }
    return this.status();
  }
}

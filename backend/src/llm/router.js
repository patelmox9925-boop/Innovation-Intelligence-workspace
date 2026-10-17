import { AllProvidersFailedError, AppError, BudgetError, LlmError } from '../errors.js';
import { sha256 } from '../cache.js';
import { CircuitBreaker } from './circuitBreaker.js';
import { LocalLimiter } from './limiter.js';
import { SECURITY_GUARD, estimateTokens, extractJson } from './promptSafety.js';

const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAX_MESSAGES = 40;

/**
 * Central LLM router. A task (query_planning, repo_comparison, final_report, chat, validation)
 * maps to an ordered list of {provider, tier}. The router:
 *   - checks budgets before spending anything,
 *   - serves identical recent requests from cache and coalesces concurrent duplicates,
 *   - skips providers that are unconfigured, disabled, tripped, over their local rate limit, or paid-but-not-allowed,
 *   - retries only errors where the request cannot have succeeded (never after an ambiguous timeout),
 *   - falls back to the next provider, and reports exactly which provider and model answered.
 * It calls ONE provider per request. A second model is used only when `validation` is requested explicitly.
 */
export class LlmRouter {
  constructor({
    config,
    adapters,
    usage,
    cache,
    logger,
    now = () => Date.now(),
    sleep = defaultSleep,
    random = Math.random,
    breaker = new CircuitBreaker({ now }),
    limiter = new LocalLimiter({ now }),
    maxRetries = 1,
    baseBackoffMs = 500,
    maxBackoffMs = 4000,
    maxLocalWaitMs = 3000,
  }) {
    Object.assign(this, { config, adapters, usage, cache, logger, now, sleep, random, breaker, limiter, maxRetries, baseBackoffMs, maxBackoffMs, maxLocalWaitMs });
    this.health = new Map(); // provider -> {lastOkAt, lastError:{kind, at}}
  }

  // ---------------------------------------------------------------- routing

  #resolveRoute(policy, excludeProviders = []) {
    return policy.route.map((entry, index) => {
      const cfg = this.config.llm.providers[entry.provider];
      const adapter = this.adapters.get(entry.provider);
      const base = { provider: entry.provider, tier: entry.tier, model: cfg?.models?.[entry.tier] ?? null, cfg, adapter };
      if (!cfg || !adapter) return { ...base, eligible: false, reason: 'unknown_provider' };
      if (excludeProviders.includes(entry.provider)) return { ...base, eligible: false, reason: 'excluded_for_independent_check' };
      if (!cfg.apiKey) return { ...base, eligible: false, reason: 'no_api_key' };
      if (!cfg.enabled) return { ...base, eligible: false, reason: 'disabled' };
      if (cfg.paid && index > 0 && !this.config.llm.allowPaidFallback) return { ...base, eligible: false, reason: 'paid_fallback_not_allowed' };
      if (!base.model) return { ...base, eligible: false, reason: 'no_model_configured' };
      return { ...base, eligible: true };
    });
  }

  // ---------------------------------------------------------------- public API

  /**
   * @param {object} req
   * @param {string} req.task        one of the configured tasks
   * @param {string} [req.system]    task instructions (the security guard is appended automatically)
   * @param {string} [req.user]      single user message, or
   * @param {{role:'user'|'assistant', content:string}[]} [req.messages]
   * @param {boolean} [req.json]     expect a JSON object (defaults to the task policy)
   * @param {{safeParse:Function}} [req.schema]  optional zod schema for the parsed JSON
   * @param {string[]} [req.excludeProviders]    e.g. the provider that produced the conclusion being validated
   */
  async run(req) {
    const policy = this.config.llm.tasks[req.task];
    if (!policy) throw new AppError('unknown_task', `Unknown LLM task "${req.task}".`, { status: 500 });
    const wantJson = req.json ?? policy.json;
    const messages = this.#buildMessages({ system: req.system, user: req.user, messages: req.messages, json: wantJson });

    const estInput = estimateTokens(messages);
    if (estInput > policy.maxInputTokens) {
      throw new BudgetError('input_too_large', `The "${req.task}" prompt is about ${estInput} tokens, over its ${policy.maxInputTokens}-token limit. Send less evidence.`, {
        estimatedTokens: estInput,
        limit: policy.maxInputTokens,
      });
    }
    const maxOut = Math.min(req.maxOutputTokens ?? policy.maxOutputTokens, policy.maxOutputTokens);

    if (policy.dailyRequestBudget != null && this.usage.taskRequestsLast24h(req.task) >= policy.dailyRequestBudget) {
      throw new BudgetError('task_budget_exhausted', `The daily request budget for "${req.task}" (${policy.dailyRequestBudget}) is used up. Cached results are still available.`, {
        task: req.task,
        budget: policy.dailyRequestBudget,
      });
    }

    const exclude = [...(req.excludeProviders ?? [])].sort();
    const cacheable = req.useCache !== false && policy.cacheTtlMs > 0;
    const cacheKey = cacheable ? `llm:${sha256(JSON.stringify({ t: req.task, m: messages, o: maxOut, j: wantJson, x: exclude, temp: policy.temperature }))}` : null;

    if (cacheKey) {
      const hit = this.cache.get(cacheKey);
      if (hit && !hit.stale) {
        this.usage.record({ kind: 'llm', task: req.task, provider: hit.value.provider, model: hit.value.model, ok: true, cached: true });
        if (req.onDelta && hit.value.content) req.onDelta(hit.value.content);
        return { ...hit.value, cached: true, cachedAt: new Date(hit.createdAt).toISOString() };
      }
    }

    const execute = async () => {
      const result = await this.#execute({ task: req.task, policy, messages, wantJson, schema: req.schema, maxOut, estInput, exclude, signal: req.signal, req });
      if (cacheKey) this.cache.set(cacheKey, result, { ttlMs: policy.cacheTtlMs, kind: 'llm' });
      return result;
    };
    return cacheKey ? this.cache.singleFlight(cacheKey, execute) : execute();
  }

  #buildMessages({ system, user, messages, json }) {
    const sys = [
      system?.trim(),
      json ? 'Respond with a single valid JSON object and nothing else (no markdown fences, no commentary).' : '',
      SECURITY_GUARD,
    ]
      .filter(Boolean)
      .join('\n\n');
    const convo = messages ?? [{ role: 'user', content: user ?? '' }];
    if (!Array.isArray(convo) || convo.length === 0 || convo.length > MAX_MESSAGES) {
      throw new AppError('invalid_messages', `A request needs between 1 and ${MAX_MESSAGES} messages. Summarize older history first.`, { status: 400 });
    }
    for (const m of convo) {
      if (!m || !['user', 'assistant'].includes(m.role) || typeof m.content !== 'string') {
        // 'system' is rejected on purpose: callers cannot bypass the security guard.
        throw new AppError('invalid_messages', 'Messages must be {role: "user"|"assistant", content: string}.', { status: 400 });
      }
    }
    return [{ role: 'system', content: sys }, ...convo];
  }

  // ---------------------------------------------------------------- execution

  async #execute({ task, policy, messages, wantJson, schema, maxOut, estInput, exclude, signal, req = {} }) {
    const streamState = { sent: false };
    const onDelta = req.onDelta
      ? (piece) => {
          streamState.sent = true;
          req.onDelta(piece);
        }
      : null;
    const attempts = [];
    const route = this.#resolveRoute(policy, exclude);

    const totalEst = estInput + maxOut;
    let routeIndex = -1;
    for (const r of route) {
      routeIndex += 1;
      if (!r.eligible) {
        // Listed in route order so the attempt report reads chronologically.
        attempts.push({ provider: r.provider, model: r.model, skipped: true, reason: r.reason });
        continue;
      }
      const { cfg, adapter, model } = r;
      const skip = (reason, extra = {}) => attempts.push({ provider: r.provider, model, skipped: true, reason, ...extra });

      if (cfg.limits.tpm && totalEst > cfg.limits.tpm) {
        skip('request_exceeds_provider_tpm', { estimatedTokens: totalEst, tpm: cfg.limits.tpm });
        continue;
      }
      if (cfg.limits.rpd && this.usage.providerRequestsLast24h(r.provider) >= cfg.limits.rpd) {
        skip('daily_limit_reached', { rpd: cfg.limits.rpd });
        continue;
      }
      if (!this.breaker.canRequest(r.provider)) {
        skip('circuit_open', { until: this.breaker.snapshot(r.provider).openUntil });
        continue;
      }
      const gate = this.limiter.check(r.provider, cfg.limits, totalEst);
      if (!gate.ok) {
        if (gate.waitMs > this.maxLocalWaitMs) {
          this.breaker.releaseProbe(r.provider);
          skip('local_rate_limit', { window: gate.reason, waitMs: gate.waitMs });
          continue;
        }
        await this.sleep(gate.waitMs);
      }

      let lastErr = null;
      for (let n = 0; n <= this.maxRetries; n += 1) {
        // Streaming: if an earlier attempt already sent text, tell the caller to clear it before this one starts.
        if (streamState.sent) {
          streamState.sent = false;
          req.onReset?.();
        }
        this.limiter.record(r.provider, totalEst);
        const started = this.now();
        try {
          const out = await adapter.complete({ model, messages, maxOutputTokens: maxOut, temperature: policy.temperature, json: wantJson, reasoningEffort: policy.reasoningEffort, signal, onDelta: onDelta });
          let data;
          if (wantJson) {
            try {
              data = extractJson(out.content);
            } catch {
              throw new LlmError('invalid_response', `${cfg.label} did not return valid JSON.`, { provider: r.provider, model, retryable: false });
            }
            if (schema) {
              const parsed = schema.safeParse(data);
              if (!parsed.success) {
                const first = parsed.error.issues?.[0];
                throw new LlmError('invalid_response', `${cfg.label} JSON did not match the expected shape (${first?.path?.join('.') || 'root'}: ${first?.message ?? 'invalid'}).`, { provider: r.provider, model, retryable: false });
              }
              data = parsed.data;
            }
          }
          const latencyMs = this.now() - started;
          const promptTokens = out.usage?.promptTokens ?? estInput;
          const completionTokens = out.usage?.completionTokens ?? estimateTokens(out.content);
          const reasoningTokens = out.usage?.reasoningTokens ?? null;
          const cachedPromptTokens = out.usage?.cachedPromptTokens ?? null;
          const detail = reasoningTokens != null || cachedPromptTokens != null || out.finishReason === 'length' ? JSON.stringify({ reasoningTokens, cachedPromptTokens, finishReason: out.finishReason }) : null;
          this.usage.record({ kind: 'llm', task, provider: r.provider, model, ok: true, latencyMs, promptTokens, completionTokens, estimated: !out.usage, detail });
          this.breaker.onSuccess(r.provider);
          this.#noteHealth(r.provider, { ok: true });
          attempts.push({ provider: r.provider, model, ok: true, latencyMs, attempt: n + 1 });
          this.logger?.info('llm.ok', { task, provider: r.provider, model, latencyMs, promptTokens, completionTokens, fallbackUsed: routeIndex > 0 });
          return {
            task,
            content: out.content,
            finishReason: out.finishReason ?? null,
            data,
            provider: r.provider,
            model,
            tier: r.tier,
            paid: cfg.paid,
            cached: false,
            fallbackUsed: routeIndex > 0,
            usage: { promptTokens, completionTokens, reasoningTokens, cachedPromptTokens, estimated: !out.usage },
            latencyMs,
            attempts,
          };
        } catch (e) {
          const err = e instanceof LlmError ? e : new LlmError('invalid_response', 'Unexpected error while handling the provider response.', { provider: r.provider, model, retryable: false });
          const latencyMs = this.now() - started;
          this.usage.record({ kind: 'llm', task, provider: r.provider, model, ok: false, errorKind: err.kind, latencyMs, promptTokens: estInput, estimated: true });
          attempts.push({ provider: r.provider, model, ok: false, errorKind: err.kind, status: err.status, message: err.message, latencyMs, attempt: n + 1 });
          this.logger?.warn('llm.fail', { task, provider: r.provider, model, kind: err.kind, status: err.status, attempt: n + 1 });
          if (err.kind === 'aborted') {
            this.breaker.releaseProbe(r.provider);
            throw err;
          }
          lastErr = err;
          const waitMs = Math.max(err.retryAfterMs ?? 0, this.baseBackoffMs * 2 ** n) + Math.floor(this.random() * 250);
          const canRetry = err.retryable && n < this.maxRetries && (err.retryAfterMs ?? 0) <= this.maxBackoffMs && waitMs <= this.maxBackoffMs + 250;
          if (!canRetry) break;
          await this.sleep(waitMs);
        }
      }
      // Provider-level health is judged once per request, after its retries are spent.
      this.breaker.onFailure(r.provider, lastErr);
      this.#noteHealth(r.provider, { ok: false, kind: lastErr.kind });
    }
    throw new AllProvidersFailedError(task, attempts);
  }

  #noteHealth(provider, { ok, kind }) {
    const h = this.health.get(provider) ?? {};
    if (ok) h.lastOkAt = this.now();
    else h.lastError = { kind, at: this.now() };
    this.health.set(provider, h);
  }

  // ---------------------------------------------------------------- operator tools

  /** Tiny live test of one provider (Settings > Test provider). Never throws; reports the outcome. */
  async ping(providerId, tier = 'fast') {
    const cfg = this.config.llm.providers[providerId];
    const adapter = this.adapters.get(providerId);
    if (!cfg || !adapter) return { ok: false, provider: providerId, errorKind: 'config', message: 'Unknown provider.' };
    if (!cfg.apiKey) return { ok: false, provider: providerId, errorKind: 'config', message: `${cfg.label} API key is not set in .env.` };
    if (!cfg.enabled) return { ok: false, provider: providerId, errorKind: 'config', message: `${cfg.label} is disabled. Set its *_ENABLED flag in .env to test it.` };
    const model = cfg.models[tier] ?? cfg.models.fast;
    const started = this.now();
    try {
      const out = await adapter.complete({
        model,
        messages: [{ role: 'user', content: 'Reply with the single word: ok' }],
        maxOutputTokens: this.config.llm.tasks.ping?.maxOutputTokens ?? 400,
        temperature: 0,
        json: false,
      });
      const latencyMs = this.now() - started;
      this.usage.record({ kind: 'llm', task: 'ping', provider: providerId, model, ok: true, latencyMs, promptTokens: out.usage?.promptTokens ?? 30, completionTokens: out.usage?.completionTokens ?? 5, estimated: !out.usage });
      this.breaker.onSuccess(providerId);
      this.#noteHealth(providerId, { ok: true });
      return { ok: true, provider: providerId, model, latencyMs, reply: out.content.trim().slice(0, 40), paid: cfg.paid };
    } catch (e) {
      const err = e instanceof LlmError ? e : new LlmError('invalid_response', 'Unexpected error.', { provider: providerId, model });
      this.usage.record({ kind: 'llm', task: 'ping', provider: providerId, model, ok: false, errorKind: err.kind, latencyMs: this.now() - started });
      this.breaker.onFailure(providerId, err);
      this.#noteHealth(providerId, { ok: false, kind: err.kind });
      return { ok: false, provider: providerId, model, errorKind: err.kind, status: err.status, message: err.message, retryAfterMs: err.retryAfterMs };
    }
  }

  /** Read-only snapshot for the Settings page. Contains no secrets. */
  describe() {
    const providers = Object.values(this.config.llm.providers).map((cfg) => {
      const h = this.health.get(cfg.id) ?? {};
      let status = 'unverified';
      if (h.lastOkAt && (!h.lastError || h.lastOkAt >= h.lastError.at)) status = 'ok';
      else if (h.lastError) status = 'failing';
      return {
        id: cfg.id,
        label: cfg.label,
        configured: Boolean(cfg.apiKey),
        enabled: cfg.enabled,
        paid: cfg.paid,
        models: cfg.models,
        limits: cfg.limits,
        docs: cfg.docs,
        health: {
          status,
          lastOkAt: h.lastOkAt ? new Date(h.lastOkAt).toISOString() : null,
          lastError: h.lastError ? { kind: h.lastError.kind, at: new Date(h.lastError.at).toISOString() } : null,
        },
        breaker: this.breaker.snapshot(cfg.id),
        localWindow: this.limiter.usage(cfg.id),
        requestsLast24h: this.usage.providerRequestsLast24h(cfg.id),
      };
    });
    const tasks = Object.values(this.config.llm.tasks).map((t) => ({
      name: t.name,
      description: t.description,
      maxInputTokens: t.maxInputTokens,
      maxOutputTokens: t.maxOutputTokens,
      dailyRequestBudget: t.dailyRequestBudget,
      requestsLast24h: this.usage.taskRequestsLast24h(t.name),
      cacheTtlHours: t.cacheTtlMs / 3_600_000,
      reasoningEffort: t.reasoningEffort ?? null,
      route: this.#resolveRoute(t).map((r) => ({ provider: r.provider, tier: r.tier, model: r.model, eligible: r.eligible, reason: r.reason ?? null })),
    }));
    return {
      providers,
      tasks,
      policy: { allowPaidFallback: this.config.llm.allowPaidFallback, ...this.config.llm.routing },
    };
  }
}

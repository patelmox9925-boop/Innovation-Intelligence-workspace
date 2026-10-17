// Records every external request (LLM and GitHub) so cost, quota and failures are visible.
// Only metadata is stored: never prompts, responses, keys or user content.

export class UsageTracker {
  constructor(db, { now = () => Date.now() } = {}) {
    this.db = db;
    this.now = now;
    this.insert = db.prepare(
      `INSERT INTO usage_log (ts, kind, task, provider, model, ok, error_kind, latency_ms, prompt_tokens, completion_tokens, estimated, cached, detail)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    this.countProviderSince = db.prepare(
      `SELECT COUNT(*) AS n FROM usage_log WHERE kind = 'llm' AND provider = ? AND cached = 0 AND task != 'ping' AND ts >= ?`,
    );
    this.countProviderAnySince = db.prepare(
      `SELECT COUNT(*) AS n FROM usage_log WHERE kind = 'llm' AND provider = ? AND cached = 0 AND ts >= ?`,
    );
    this.countTaskSince = db.prepare(
      `SELECT COUNT(*) AS n FROM usage_log WHERE kind = 'llm' AND task = ? AND cached = 0 AND ts >= ?`,
    );
    this.summary = db.prepare(
      `SELECT kind, provider, COUNT(*) AS requests, SUM(ok) AS ok_count, SUM(CASE WHEN ok = 0 THEN 1 ELSE 0 END) AS errors,
              SUM(cached) AS cached_count, COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
              COALESCE(SUM(completion_tokens), 0) AS completion_tokens, COALESCE(AVG(latency_ms), 0) AS avg_latency_ms
       FROM usage_log WHERE ts >= ? GROUP BY kind, provider`,
    );
    this.taskSummary = db.prepare(
      `SELECT task, COUNT(*) AS requests, SUM(cached) AS cached_count, SUM(CASE WHEN ok = 0 THEN 1 ELSE 0 END) AS errors,
              COALESCE(SUM(CASE WHEN cached = 0 AND ok = 1 THEN prompt_tokens END), 0) AS prompt_tokens,
              COALESCE(SUM(CASE WHEN cached = 0 AND ok = 1 THEN completion_tokens END), 0) AS completion_tokens,
              COALESCE(SUM(json_extract(detail, '$.reasoningTokens')), 0) AS reasoning_tokens,
              COALESCE(SUM(json_extract(detail, '$.cachedPromptTokens')), 0) AS provider_cached_tokens
       FROM usage_log WHERE kind = 'llm' AND ts >= ? GROUP BY task ORDER BY prompt_tokens DESC`,
    );
    this.errorsByKind = db.prepare(
      `SELECT provider, error_kind, COUNT(*) AS n FROM usage_log WHERE ok = 0 AND ts >= ? GROUP BY provider, error_kind`,
    );
    this.recentRows = db.prepare(
      `SELECT ts, kind, task, provider, model, ok, error_kind, latency_ms, prompt_tokens, completion_tokens, estimated, cached
       FROM usage_log ORDER BY id DESC LIMIT ?`,
    );
  }

  record(r) {
    this.insert.run(
      this.now(),
      r.kind,
      r.task ?? null,
      r.provider ?? null,
      r.model ?? null,
      r.ok ? 1 : 0,
      r.errorKind ?? null,
      r.latencyMs ?? null,
      r.promptTokens ?? null,
      r.completionTokens ?? null,
      r.estimated ? 1 : 0,
      r.cached ? 1 : 0,
      r.detail ?? null,
    );
  }

  /** LLM attempts (excluding pings) for a provider in the last 24h: used for the daily request guard. */
  providerRequestsLast24h(provider) {
    return this.countProviderSince.get(provider, this.now() - 24 * 3600 * 1000).n;
  }

  taskRequestsLast24h(task) {
    return this.countTaskSince.get(task, this.now() - 24 * 3600 * 1000).n;
  }

  last24h() {
    const since = this.now() - 24 * 3600 * 1000;
    return {
      byProvider: this.summary.all(since).map((r) => ({
        kind: r.kind,
        provider: r.provider,
        requests: r.requests,
        ok: r.ok_count,
        errors: r.errors,
        cached: r.cached_count,
        promptTokens: r.prompt_tokens,
        completionTokens: r.completion_tokens,
        avgLatencyMs: Math.round(r.avg_latency_ms),
      })),
      byTask: this.taskSummary.all(since).map((r) => ({
        task: r.task,
        requests: r.requests,
        cached: r.cached_count,
        errors: r.errors,
        promptTokens: r.prompt_tokens,
        completionTokens: r.completion_tokens,
        reasoningTokens: r.reasoning_tokens,
        providerCachedTokens: r.provider_cached_tokens,
      })),
      errorsByKind: this.errorsByKind.all(since).map((r) => ({ provider: r.provider, kind: r.error_kind, count: r.n })),
    };
  }

  recent(limit = 25) {
    return this.recentRows.all(Math.min(limit, 100)).map((r) => ({
      at: new Date(r.ts).toISOString(),
      kind: r.kind,
      task: r.task,
      provider: r.provider,
      model: r.model,
      ok: Boolean(r.ok),
      errorKind: r.error_kind,
      latencyMs: r.latency_ms,
      promptTokens: r.prompt_tokens,
      completionTokens: r.completion_tokens,
      estimated: Boolean(r.estimated),
      cached: Boolean(r.cached),
    }));
  }
}

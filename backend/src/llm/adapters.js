import { LlmError } from '../errors.js';
import { redact } from '../logger.js';

/** Seconds ("30"), HTTP-date, or Gemini-style body hint ("retryDelay":"23s") -> milliseconds, or undefined. */
export function parseRetryAfterMs(headers, bodyText = '') {
  const h = headers?.get?.('retry-after');
  if (h) {
    const secs = Number(h);
    if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
    const date = Date.parse(h);
    if (Number.isFinite(date)) return Math.max(0, date - Date.now());
  }
  const m = /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/.exec(bodyText);
  if (m) return Math.round(Number(m[1]) * 1000);
  return undefined;
}

function extractMessage(bodyText) {
  try {
    const j = JSON.parse(bodyText);
    const e = Array.isArray(j) ? j[0]?.error : j?.error;
    if (typeof e === 'string') return e;
    if (typeof e?.message === 'string') return e.message;
    if (typeof j?.message === 'string') return j.message;
  } catch {
    /* not JSON */
  }
  return bodyText.slice(0, 200);
}

/**
 * Adapter for any provider that speaks the OpenAI chat-completions format
 * (Groq, Gemini's OpenAI-compatible endpoint, DeepSeek all do, per their docs).
 * Provider subclasses only override how a 429 is interpreted.
 */
export class OpenAICompatAdapter {
  constructor({ id, label, baseUrl, apiKey, paid = false, tokenParam = 'max_tokens', supportsJsonMode = true, reasoning = null, timeoutMs = 45_000, fetchImpl = globalThis.fetch }) {
    Object.assign(this, { id, label, baseUrl: baseUrl.replace(/\/+$/, ''), apiKey, paid, tokenParam, supportsJsonMode, timeoutMs });
    this.fetch = fetchImpl;
    this.quirks = { jsonModeRejected: new Set(), tokenParamOverride: null, reasoningRejected: new Set() };
    // e.g. { param: 'reasoning_effort', extra: { include_reasoning: false } } from routing.json; null = never sent.
    this.reasoning = reasoning;
  }

  get configured() {
    return Boolean(this.apiKey);
  }

  /** Decide whether a 429 means "slow down for a moment" or "out of quota for a long while". */
  classify429(message, retryAfterMs) {
    if (/per day|daily|PerDay|billing|insufficient/i.test(message)) return 'quota';
    if (retryAfterMs && retryAfterMs > 120_000) return 'quota';
    return 'rate_limit';
  }

  classifyHttp(status, bodyText, headers, model) {
    const message = redact(extractMessage(bodyText)).replace(/\s+/g, ' ').slice(0, 200);
    const retryAfterMs = parseRetryAfterMs(headers, bodyText);
    const base = { provider: this.id, model, status, retryAfterMs };
    if (status === 401 || status === 403) return new LlmError('auth', `${this.label} rejected the API key or access (${status}). ${message}`, base);
    if (status === 402) return new LlmError('quota', `${this.label} reports insufficient balance or quota (402).`, { ...base, retryable: false });
    if (status === 429) {
      const kind = this.classify429(message, retryAfterMs);
      return new LlmError(kind, `${this.label} ${kind === 'quota' ? 'quota exhausted' : 'rate limit hit'} (429). ${message}`, { ...base, retryable: kind === 'rate_limit' });
    }
    if (status === 408 || status === 504) return new LlmError('timeout', `${this.label} timed out (${status}).`, base);
    if (status >= 500) return new LlmError('server', `${this.label} server error (${status}).`, base);
    if (status === 400 || status === 404 || status === 413 || status === 422) {
      return new LlmError('bad_request', `${this.label} rejected the request (${status}): ${message}`, { ...base, retryable: false });
    }
    return new LlmError('invalid_response', `${this.label} returned unexpected status ${status}.`, base);
  }

  buildBody({ model, messages, maxOutputTokens, temperature, json, reasoningEffort }) {
    const body = { model, messages, temperature, stream: false };
    body[this.quirks.tokenParamOverride ?? this.tokenParam] = maxOutputTokens;
    if (json && this.supportsJsonMode && !this.quirks.jsonModeRejected.has(model)) body.response_format = { type: 'json_object' };
    // Thinking tokens are billed as output and count against the output limit, so each task asks for as little as it needs.
    if (reasoningEffort && this.reasoning?.param && !this.quirks.reasoningRejected.has(model)) {
      body[this.reasoning.param] = reasoningEffort;
      Object.assign(body, this.reasoning.extra ?? {});
    }
    return body;
  }

  /**
   * @returns {Promise<{content:string, usage:{promptTokens:number, completionTokens:number}|null, finishReason:string|null, model:string}>}
   */
  async complete({ model, messages, maxOutputTokens, temperature = 0.2, json = false, reasoningEffort = null, signal, onDelta = null }) {
    if (!this.apiKey) throw new LlmError('config', `${this.label} API key is not configured.`, { provider: this.id, model });

    // A 400 that blames an optional parameter is retried once without it. A 400 means the request
    // was not processed, so this cannot duplicate work or cost.
    let grown = false;
    for (let adjust = 0; adjust < 4; adjust += 1) {
      try {
        return await this.#send({ model, messages, maxOutputTokens, temperature, json, reasoningEffort, signal, onDelta });
      } catch (err) {
        // Tight output budgets save tokens; if a reasoning model spent the whole budget thinking, retry once with 1.5x room.
        if (err instanceof LlmError && err.outputLimitHit && !grown) {
          grown = true;
          maxOutputTokens = Math.ceil(maxOutputTokens * 1.5);
          continue;
        }
        if (!(err instanceof LlmError) || err.kind !== 'bad_request') throw err;
        const msg = err.message;
        if (onDelta && !this.quirks.streamUsageRejected && /stream_options|include_usage/i.test(msg)) {
          this.quirks.streamUsageRejected = true;
          continue;
        }
        if (reasoningEffort && this.reasoning?.param && !this.quirks.reasoningRejected.has(model) && /reasoning|include_reasoning|thinking/i.test(msg)) {
          this.quirks.reasoningRejected.add(model); // this model does not take the parameter: send without it from now on
          continue;
        }
        if (json && this.supportsJsonMode && !this.quirks.jsonModeRejected.has(model) && /response_format|json/i.test(msg)) {
          this.quirks.jsonModeRejected.add(model);
          continue;
        }
        if (!this.quirks.tokenParamOverride && /max_tokens|max_completion_tokens/i.test(msg)) {
          const current = this.tokenParam;
          this.quirks.tokenParamOverride = current === 'max_tokens' ? 'max_completion_tokens' : 'max_tokens';
          continue;
        }
        throw err;
      }
    }
    throw new LlmError('bad_request', `${this.label} rejected the request after parameter adjustments.`, { provider: this.id, model, retryable: false });
  }

  async #send({ model, messages, maxOutputTokens, temperature, json, reasoningEffort, signal, onDelta }) {
    const ctrl = new AbortController();
    const onAbort = () => ctrl.abort();
    signal?.addEventListener?.('abort', onAbort);
    let timedOut = false;
    let timer;
    // For streams this is an idle timeout: every chunk restarts it, so a long answer that keeps flowing is fine.
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        timedOut = true;
        ctrl.abort();
      }, this.timeoutMs);
    };
    arm();

    let res;
    let text;
    let streamed = null;
    try {
      const body = this.buildBody({ model, messages, maxOutputTokens, temperature, json, reasoningEffort });
      if (onDelta) {
        body.stream = true;
        if (!this.quirks.streamUsageRejected) body.stream_options = { include_usage: true };
      }
      res = await this.fetch(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      if (onDelta && res.ok) streamed = await readSse(res, onDelta, arm);
      else text = await res.text();
    } catch (e) {
      if (signal?.aborted) throw new LlmError('aborted', 'Request was cancelled.', { provider: this.id, model, retryable: false });
      if (timedOut || e?.name === 'AbortError') {
        throw new LlmError('timeout', `${this.label} did not answer within ${Math.round(this.timeoutMs / 1000)}s.`, { provider: this.id, model });
      }
      throw new LlmError('network', `Could not reach ${this.label}.`, { provider: this.id, model });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', onAbort);
    }

    if (!res.ok) throw this.classifyHttp(res.status, text, res.headers, model);
    if (streamed) {
      if (!streamed.content.trim()) {
        const e = new LlmError('invalid_response', `${this.label} streamed no answer text.`, { provider: this.id, model, retryable: false });
        e.outputLimitHit = streamed.finishReason === 'length';
        throw e;
      }
      return { content: streamed.content, usage: usageOf(streamed.usage), finishReason: streamed.finishReason, model: streamed.model ?? model };
    }

    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw new LlmError('invalid_response', `${this.label} returned a body that is not JSON.`, { provider: this.id, model, retryable: false });
    }
    const choice = data?.choices?.[0];
    let content = choice?.message?.content;
    if (Array.isArray(content)) content = content.map((p) => (typeof p === 'string' ? p : p?.text ?? '')).join('');
    if (typeof content !== 'string' || !content.trim()) {
      const hint = choice?.finish_reason === 'length' ? ' The output limit was reached before any answer text (reasoning models spend tokens thinking); raise the task\'s maxOutputTokens.' : '';
      const e = new LlmError('invalid_response', `${this.label} returned no answer text.${hint}`, { provider: this.id, model, retryable: false });
      e.outputLimitHit = choice?.finish_reason === 'length';
      throw e;
    }
    return { content, usage: usageOf(data.usage), finishReason: choice.finish_reason ?? null, model: typeof data.model === 'string' ? data.model : model };
  }
}

const num = (v) => (Number.isFinite(v) ? v : null);

function usageOf(u) {
  return u && Number.isFinite(u.prompt_tokens) && Number.isFinite(u.completion_tokens)
    ? {
        promptTokens: u.prompt_tokens,
        completionTokens: u.completion_tokens,
        // Hidden thinking tokens (billed as output) and prompt tokens served from the provider's prefix cache.
        reasoningTokens: num(u.completion_tokens_details?.reasoning_tokens),
        cachedPromptTokens: num(u.prompt_tokens_details?.cached_tokens ?? u.prompt_cache_hit_tokens),
      }
    : null;
}

/** Read an OpenAI-style server-sent-event stream. Calls onDelta(text) per content piece and `bump()` per chunk. */
export async function readSse(res, onDelta, bump = () => {}) {
  const out = { content: '', usage: null, finishReason: null, model: null };
  const handle = (line) => {
    if (!line.startsWith('data:')) return;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') return;
    let chunk;
    try {
      chunk = JSON.parse(payload);
    } catch {
      return; // a keep-alive or partial line; ignore
    }
    if (typeof chunk.model === 'string') out.model = chunk.model;
    const u = chunk.usage ?? chunk.x_groq?.usage; // final chunk (include_usage) or Groq's own field
    if (u) out.usage = u;
    const ch = chunk.choices?.[0];
    if (ch?.finish_reason) out.finishReason = ch.finish_reason;
    const piece = ch?.delta?.content;
    if (typeof piece === 'string' && piece) {
      out.content += piece;
      onDelta(piece);
    }
  };
  const decoder = new TextDecoder();
  let buf = '';
  for await (const part of res.body) {
    bump();
    buf += decoder.decode(part, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      handle(buf.slice(0, nl).replace(/\r$/, ''));
      buf = buf.slice(nl + 1);
    }
  }
  buf += decoder.decode();
  if (buf) handle(buf.trim());
  return out;
}

export class GroqAdapter extends OpenAICompatAdapter {
  classify429(message, retryAfterMs) {
    // Groq distinguishes per-minute (RPM/TPM) from per-day (RPD/TPD) limits in the message.
    if (/\b(requests|tokens) per day\b|\(RPD\)|\(TPD\)/i.test(message)) return 'quota';
    return super.classify429(message, retryAfterMs);
  }
}

export class GeminiAdapter extends OpenAICompatAdapter {
  classify429(message, retryAfterMs) {
    // Gemini reports RESOURCE_EXHAUSTED for both per-minute and per-day quota; the quota name tells them apart.
    if (/PerDay|per day|billing/i.test(message)) return 'quota';
    if (retryAfterMs && retryAfterMs > 120_000) return 'quota';
    return 'rate_limit';
  }
}

export class DeepSeekAdapter extends OpenAICompatAdapter {
  // DeepSeek: 402 = insufficient balance (handled in the base class), 429 = rate limit or concurrency.
}

const ADAPTER_CLASSES = { groq: GroqAdapter, gemini: GeminiAdapter, deepseek: DeepSeekAdapter };

/** One adapter per configured provider. Unknown provider ids fall back to the generic OpenAI-compatible adapter. */
export function createAdapters(config, fetchImpl = globalThis.fetch) {
  const adapters = new Map();
  for (const p of Object.values(config.llm.providers)) {
    const Cls = ADAPTER_CLASSES[p.id] ?? OpenAICompatAdapter;
    adapters.set(
      p.id,
      new Cls({ id: p.id, label: p.label, baseUrl: p.baseUrl, apiKey: p.apiKey, paid: p.paid, tokenParam: p.tokenParam, supportsJsonMode: p.supportsJsonMode, reasoning: p.reasoning ?? null, timeoutMs: config.llm.timeoutMs, fetchImpl }),
    );
  }
  return adapters;
}

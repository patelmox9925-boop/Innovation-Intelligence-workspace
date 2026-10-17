# Provider facts (verified 2026-10-17)

Read from each provider's official documentation on the date above. These change; re-check
before relying on them. "Not live-verified" means the fact comes from documentation only and has not
yet been confirmed with a real call from your key (use `npm run smoke`).

## GitHub REST API
Source: docs.github.com (rate limits, search, best practices)

| Fact | Value |
|---|---|
| Unauthenticated limit | 60 requests/hour per IP |
| Personal access token limit | 5,000 requests/hour |
| Search (repositories) | 30 requests/min authenticated, 10/min unauthenticated |
| Search results | max 100 per page, max 1,000 per query; queries over 256 characters or with more than 5 AND/OR/NOT operators are rejected |
| Conditional requests | A `304` does not count against the primary limit **only when the request is authenticated** |
| Secondary limits | Send requests serially; honour `retry-after`; if `x-ratelimit-remaining` is 0 wait until `x-ratelimit-reset`; otherwise wait at least 1 minute. Continuing while limited can get an integration banned |
| Quota headers | `x-ratelimit-limit / remaining / used / reset / resource` |
| `/rate_limit` endpoint | The docs reviewed do not say whether it counts, so the app only calls it on an explicit button press |

How the app uses this: all requests go through one serial queue, searches are spaced 2.1 s apart (6.5 s without a token),
responses are cached (24 h search, 7 d README) and revalidated with ETags, and the client stops before the quota is gone.

## Groq (OpenAI-compatible)
Source: console.groq.com/docs (rate-limits, models, api-reference)

- Endpoint: `POST https://api.groq.com/openai/v1/chat/completions`, `Authorization: Bearer <key>`.
- Token limit field: `max_completion_tokens` (`max_tokens` is deprecated). JSON mode: `response_format: {"type":"json_object"}`.
- Free-tier table lists `openai/gpt-oss-20b` and `openai/gpt-oss-120b` at **30 RPM, 1K requests/day, 8K tokens/min, 200K tokens/day**.
  The 8K tokens/min limit is the reason every task has a small input budget.
- 429 responses carry `retry-after`. Rate-limit headers: `x-ratelimit-*`.
- Also listed as production models: `llama-3.3-70b-versatile`, `llama-3.1-8b-instant` (not in the free-limits table, so not used by default).
- Not live-verified: whether your key can call the two default models.

## Google Gemini (OpenAI-compatible endpoint)
Source: ai.google.dev/gemini-api/docs (rate-limits, models, openai)

- Endpoint: `https://generativelanguage.googleapis.com/v1beta/openai/chat/completions`, bearer auth with the Gemini key.
- The docs **do not publish free-tier numbers**: limits are per project and visible at aistudio.google.com/rate-limit.
  Set `GEMINI_RPM`, `GEMINI_TPM`, `GEMINI_RPD` in `.env` to match; until then the app only reacts to 429s.
- Listed models: `gemini-3.8-flash`, `gemini-3.6-flash` (stable), `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite` (stable), `gemini-3.1-pro-preview`. The 2.5 family is for existing users only.
- Gemini 3 models always "think", so token limits include thinking. Tasks have generous output caps; an empty answer with `finish_reason: length` is reported as an invalid response.
- Not documented on the compatibility page: `max_tokens` and `temperature` support, and `response_format: json_object`.
  The adapter therefore uses prompt-based JSON for Gemini and, if a 400 blames a parameter, retries once without it or with the other token field.
- Not live-verified: free-tier availability of the default models for your project.

## DeepSeek (OpenAI-compatible)
Source: api-docs.deepseek.com (pricing, create-chat-completion, error codes)

- Endpoint: `POST https://api.deepseek.com/chat/completions`.
- Models: `deepseek-flash` (V4.1 Flash) and `deepseek-v4-pro`. **Pay-as-you-go**; no free tier is documented. It is therefore **off by default**
  (`DEEPSEEK_ENABLED=false`), and even when on it is used only as a fallback if `ALLOW_PAID_FALLBACK=true`.
- JSON mode needs an instruction to produce JSON in the prompt (the router adds it).
- Errors: 401 bad key, 402 insufficient balance, 422 invalid parameters, 429 rate limit, 500/503 server.

## Error classification used by the router

| Kind | Examples | Retried on same provider? | Opens circuit breaker? |
|---|---|---|---|
| auth | 401, 403 | no | yes, 30 min |
| quota | 402, per-day 429 | no | yes, until reset (or 1 h) |
| rate_limit | per-minute 429 | once, if `retry-after` is short | yes, for the retry-after window |
| network | connection failure | once | after 3 consecutive |
| timeout | no answer in time | **never** (the call may have succeeded) | after 3 consecutive |
| server | 5xx | once | after 3 consecutive |
| invalid_response | not JSON, wrong shape, empty | no (next provider) | no |
| bad_request | 400, 404, 422 | no (one parameter adjustment for known quirks) | no |

## Reasoning effort (added 2026-10-17)
Both default model families think before answering, and thinking tokens are billed as output.
- Groq gpt-oss-20b / gpt-oss-120b: `reasoning_effort` = `low` | `medium` | `high`; `include_reasoning: false` drops the reasoning text from the response. Source: https://console.groq.com/docs/reasoning
- Gemini (OpenAI-compatible endpoint): `reasoning_effort` = `low` | `medium` | `high`. Gemini 3 maps it to `thinking_level`; 2.5 maps it to a thinking budget (low = 1,024). Thinking cannot be fully turned off for Gemini 3. Source: https://ai.google.dev/gemini-api/docs/openai
- DeepSeek: not sent.
If a model rejects the parameter (HTTP 400 naming it), the adapter retries once without it and remembers that for the model.

/** Thin fetch wrapper. Errors carry the backend's typed error so the UI can explain them. */
export class ApiError extends Error {
  constructor(message, { status, code, retryable, details } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.retryable = Boolean(retryable);
    this.details = details;
  }
}

export async function api(path, { method = 'GET', body, signal } = {}) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    throw new ApiError('Cannot reach the backend on port 3001. Start it with `npm run dev`.', { code: 'backend_unreachable', retryable: true });
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = data?.error;
    throw new ApiError(err?.message ?? `Request failed (HTTP ${res.status}).`, { status: res.status, code: err?.code, retryable: err?.retryable, details: err?.details });
  }
  return data;
}

/**
 * POST and read a server-sent-event stream. Handlers: onDelta(text), onReset(), and the promise resolves with the
 * `done` payload. Errors before the stream opens (validation, 404) and `error` events both reject with ApiError.
 */
export async function streamApi(path, { body, signal, onDelta, onReset } = {}) {
  let res;
  try {
    res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'text/event-stream' }, body: JSON.stringify(body), signal });
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    throw new ApiError('Cannot reach the backend on port 3001. Start it with `npm run dev`.', { code: 'backend_unreachable', retryable: true });
  }
  if (!res.ok || !(res.headers.get('content-type') || '').includes('event-stream')) {
    const data = await res.json().catch(() => null);
    const err = data?.error;
    throw new ApiError(err?.message ?? `Request failed (HTTP ${res.status}).`, { status: res.status, code: err?.code, retryable: err?.retryable });
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let done = null;
  for (;;) {
    const { value, done: end } = await reader.read();
    if (end) break;
    buf += decoder.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const event = /^event: (.+)$/m.exec(block)?.[1];
      const raw = /^data: (.*)$/m.exec(block)?.[1];
      const data = raw ? JSON.parse(raw) : {};
      if (event === 'delta') onDelta?.(data.text ?? '');
      else if (event === 'reset') onReset?.();
      else if (event === 'done') done = data;
      else if (event === 'error') throw new ApiError(data.error?.message ?? 'The model could not answer.', { code: data.error?.code, retryable: data.error?.retryable });
    }
  }
  if (!done) throw new ApiError('The answer stream ended early. Try again.', { code: 'stream_incomplete', retryable: true });
  return done;
}

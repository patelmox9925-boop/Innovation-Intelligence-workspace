// Client for the Python AI service (embeddings + ranking). The service holds no keys and is optional:
// when it is down the pipeline falls back to GitHub's preliminary ordering and says so.
export class AiClient {
  constructor({ baseUrl, fetchImpl = globalThis.fetch, timeoutMs = 120_000 }) {
    this.baseUrl = baseUrl;
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs; // first call may download the ~90 MB model
  }

  async rank(idea, candidates) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(`${this.baseUrl}/rank`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ idea, candidates }),
        signal: ctrl.signal,
      });
      if (!res.ok) throw new Error(`AI service returned HTTP ${res.status}`);
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }
}

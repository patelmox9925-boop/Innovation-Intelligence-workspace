import crypto from 'node:crypto';

export function sha256(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

/**
 * Two-layer cache: a small in-memory LRU in front of SQLite.
 * Entries are kept after they expire ("stale") so that callers can
 *   - revalidate them with an ETag (free for authenticated GitHub requests), and
 *   - fall back to them when a service is rate limited or down.
 */
export class Cache {
  constructor(db, { maxMemory = 500, now = () => Date.now() } = {}) {
    this.db = db;
    this.maxMemory = maxMemory;
    this.now = now;
    this.memory = new Map();
    this.inFlight = new Map();
    this.counters = { hits: 0, misses: 0, staleServed: 0 };
    this.stmts = {
      get: db.prepare('SELECT key, kind, value, etag, created_at, expires_at FROM cache WHERE key = ?'),
      upsert: db.prepare(
        `INSERT INTO cache (key, kind, value, etag, created_at, expires_at, hits)
         VALUES (?, ?, ?, ?, ?, ?, 0)
         ON CONFLICT(key) DO UPDATE SET kind = excluded.kind, value = excluded.value, etag = excluded.etag,
           created_at = excluded.created_at, expires_at = excluded.expires_at`,
      ),
      touch: db.prepare('UPDATE cache SET expires_at = ?, created_at = ? WHERE key = ?'),
      hit: db.prepare('UPDATE cache SET hits = hits + 1 WHERE key = ?'),
      count: db.prepare('SELECT kind, COUNT(*) AS entries, COALESCE(SUM(hits), 0) AS hits FROM cache GROUP BY kind'),
      purge: db.prepare('DELETE FROM cache WHERE expires_at < ?'),
    };
  }

  /** @returns {{value:any, etag:string|null, createdAt:number, expiresAt:number, stale:boolean, kind:string}|null} */
  get(key) {
    let entry = this.memory.get(key);
    if (entry) {
      this.memory.delete(key); // refresh LRU position
      this.memory.set(key, entry);
    } else {
      const row = this.stmts.get.get(key);
      if (!row) {
        this.counters.misses += 1;
        return null;
      }
      let value;
      try {
        value = JSON.parse(row.value);
      } catch {
        return null; // corrupt entry: treat as a miss
      }
      entry = { value, etag: row.etag ?? null, createdAt: row.created_at, expiresAt: row.expires_at, kind: row.kind };
      this.#remember(key, entry);
    }
    const stale = entry.expiresAt <= this.now();
    if (stale) this.counters.staleServed += 1;
    else {
      this.counters.hits += 1;
      this.stmts.hit.run(key);
    }
    return { ...entry, stale };
  }

  set(key, value, { ttlMs, kind = 'generic', etag = null }) {
    const createdAt = this.now();
    const expiresAt = createdAt + ttlMs;
    this.stmts.upsert.run(key, kind, JSON.stringify(value), etag, createdAt, expiresAt);
    this.#remember(key, { value, etag, createdAt, expiresAt, kind });
  }

  /** Extend an entry's life after a successful revalidation (HTTP 304). */
  touch(key, ttlMs) {
    const createdAt = this.now();
    const expiresAt = createdAt + ttlMs;
    this.stmts.touch.run(expiresAt, createdAt, key);
    const entry = this.memory.get(key);
    if (entry) {
      entry.expiresAt = expiresAt;
      entry.createdAt = createdAt;
    }
  }

  /** Run `fn` once for concurrent callers with the same key (prevents duplicate API calls). */
  singleFlight(key, fn) {
    const existing = this.inFlight.get(key);
    if (existing) return existing;
    const p = (async () => fn())().finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, p);
    return p;
  }

  purgeExpired(olderThanMs = 30 * 24 * 3600 * 1000) {
    return this.stmts.purge.run(this.now() - olderThanMs).changes;
  }

  stats() {
    const byKind = this.stmts.count.all().map((r) => ({ kind: r.kind, entries: r.entries, hits: r.hits }));
    return { ...this.counters, byKind, memoryEntries: this.memory.size };
  }

  #remember(key, entry) {
    this.memory.delete(key);
    this.memory.set(key, entry);
    if (this.memory.size > this.maxMemory) this.memory.delete(this.memory.keys().next().value);
  }
}

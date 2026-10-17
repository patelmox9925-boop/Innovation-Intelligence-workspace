import { buildConfig } from '../src/config.js';
import { openDatabase } from '../src/db.js';
import { Cache } from '../src/cache.js';
import { UsageTracker } from '../src/usage.js';
import { silentLogger } from '../src/logger.js';
import { loadRouting } from '../src/config.js';

export const TEST_GITHUB_TOKEN = 'ghp_TESTTOKEN1234567890abcdefghijklmnop';
export const TEST_GROQ_KEY = 'gsk_TESTKEYGROQ1234567890abcdef';
export const TEST_GEMINI_KEY = 'AIzaTESTKEYGEMINI1234567890abcdefghij';
export const TEST_DEEPSEEK_KEY = 'sk-TESTKEYDEEPSEEK1234567890abcdef';

export function makeClock(start = 1_700_000_000_000) {
  let t = start;
  return { now: () => t, advance: (ms) => (t += ms), set: (v) => (t = v) };
}

export function makeEnv(overrides = {}) {
  return {
    WORKSPACE_GITHUB_TOKEN: TEST_GITHUB_TOKEN,
    GROQ_API_KEY: TEST_GROQ_KEY,
    GEMINI_API_KEY: TEST_GEMINI_KEY,
    DEEPSEEK_API_KEY: TEST_DEEPSEEK_KEY,
    DEEPSEEK_ENABLED: 'false',
    ALLOW_PAID_FALLBACK: 'false',
    DATABASE_PATH: ':memory:',
    ...overrides,
  };
}

export function makeTestEnv({ env = {}, clock = makeClock() } = {}) {
  const config = buildConfig(makeEnv(env), loadRouting({}));
  const db = openDatabase(':memory:');
  const cache = new Cache(db, { now: clock.now });
  const usage = new UsageTracker(db, { now: clock.now });
  return { config, db, cache, usage, clock, logger: silentLogger };
}

/** Build a fetch stub from a handler (url, init) => {status, body, headers} | Response | throws. Records calls. */
export function fakeFetch(handler) {
  const calls = [];
  const fn = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    const out = await handler(String(url), init, calls.length);
    if (out instanceof Response) return out;
    const { status = 200, body = {}, headers = {}, text } = out;
    const payload = text !== undefined ? text : JSON.stringify(body);
    return new Response(status === 304 ? null : payload, { status, headers });
  };
  fn.calls = calls;
  return fn;
}

export function rateHeaders({ limit = 5000, remaining = 4990, reset = 1_700_003_600, resource = 'core', etag } = {}) {
  const h = {
    'x-ratelimit-limit': String(limit),
    'x-ratelimit-remaining': String(remaining),
    'x-ratelimit-reset': String(reset),
    'x-ratelimit-resource': resource,
  };
  if (etag) h.etag = etag;
  return h;
}

export function repoItem(id, fullName, extra = {}) {
  const [owner, name] = fullName.split('/');
  return {
    id,
    full_name: fullName,
    name,
    owner: { login: owner },
    html_url: `https://github.com/${fullName}`,
    description: extra.description ?? `${name} project`,
    language: extra.language ?? 'Python',
    topics: extra.topics ?? [],
    stargazers_count: extra.stars ?? 10,
    forks_count: 1,
    open_issues_count: 0,
    license: { spdx_id: 'MIT' },
    archived: false,
    fork: false,
    created_at: '2024-01-01T00:00:00Z',
    updated_at: '2025-01-01T00:00:00Z',
    pushed_at: '2025-01-01T00:00:00Z',
    default_branch: 'main',
  };
}

/** A stand-in for the AI service that gives deterministic rankings without Python. */
export const HashingAiForTests = {
  async rank(idea, candidates) {
    const toks = (t) => new Set(String(t ?? '').toLowerCase().match(/[a-z]{4,}/g) ?? []);
    const mine = toks([idea.name, idea.description, idea.problem, ...(idea.features ?? [])].join(' '));
    const results = candidates.map((c) => {
      const text = `${c.fullName} ${c.description} ${(c.topics ?? []).join(' ')} ${c.readme ?? ''}`;
      const theirs = toks(text);
      let hit = 0;
      for (const w of mine) if (theirs.has(w)) hit += 1;
      return { id: c.id, fullName: c.fullName, score: hit / Math.max(1, mine.size), components: {}, basis: { hasReadme: Boolean(c.readme) }, evidence: c.readme ? [{ chunkId: `${c.fullName}#1`, source: 'readme', text: c.readme.slice(0, 450), similarity: 0.5 }] : [], featureMatches: [] };
    });
    results.sort((a, b) => b.score - a.score);
    results.forEach((r, i) => { r.rank = i + 1; r.band = r.score > 0.3 ? 'high' : r.score > 0.15 ? 'moderate' : 'low'; });
    return { results, method: { backend: 'test-hashing', model: 't', semantic: false, calibrated: false }, embedding: { state: 'fallback' } };
  },
};

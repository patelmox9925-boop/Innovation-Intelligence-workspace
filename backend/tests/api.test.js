import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { GitHubClient } from '../src/github/client.js';
import { createAdapters } from '../src/llm/adapters.js';
import { LlmRouter } from '../src/llm/router.js';
import { fakeFetch, makeTestEnv, rateHeaders, repoItem, TEST_GEMINI_KEY, TEST_GITHUB_TOKEN, TEST_GROQ_KEY } from './helpers.js';

const IDEA = {
  name: 'CropGuard',
  description: 'Detect crop diseases from leaf photos and recommend local treatments for farmers',
  problem: 'Farmers lose yield because plant diseases are identified too late',
  targetUsers: 'smallholder farmers',
  features: ['leaf image disease classification', 'weather based risk alerts'],
};

/** Boot the real app on an ephemeral port with fake GitHub / LLM / AI-service transports. */
async function boot({ github = {}, llm = {}, env = {}, aiUp = true } = {}) {
  const t = makeTestEnv({ env });
  const ghFetch = fakeFetch(
    github.handler ??
      ((url) => {
        const u = new URL(url);
        if (u.pathname === '/search/repositories') {
          return { body: { total_count: 2, items: [repoItem(1, 'acme/plant-doctor', { description: 'crop disease detection from leaf images' }), repoItem(2, 'acme/weather', { description: 'weather alerts for farmers' })] }, headers: rateHeaders({ limit: 30, remaining: 25, resource: 'search' }) };
        }
        if (u.pathname.endsWith('/readme')) return { text: '# readme', headers: rateHeaders() };
        if (u.pathname === '/rate_limit') return { body: { resources: { core: { limit: 5000, remaining: 4999, reset: 1_700_003_600 }, search: { limit: 30, remaining: 30, reset: 1_700_003_600 } } } };
        return { status: 404, body: { message: 'Not Found' }, headers: rateHeaders() };
      }),
  );
  const client = new GitHubClient({ config: t.config, cache: t.cache, usage: t.usage, fetchImpl: ghFetch, now: t.clock.now, sleep: async (ms) => t.clock.advance(ms) });

  const llmFetch = fakeFetch(llm.handler ?? (() => ({ body: { choices: [{ message: { content: '{"queries":[{"q":"plant pathology classifier","purpose":"synonym"}]}' } }], usage: { prompt_tokens: 50, completion_tokens: 10 } } })));
  const router = new LlmRouter({ config: t.config, adapters: createAdapters(t.config, llmFetch), usage: t.usage, cache: t.cache, logger: t.logger, now: t.clock.now, sleep: async (ms) => t.clock.advance(ms), random: () => 0 });

  const aiFetch = async (url, init) => {
    if (String(url).includes('/health')) return aiUp ? new Response(JSON.stringify({ status: 'ok', service: 'ai-service' }), { status: 200 }) : Promise.reject(new TypeError('connect ECONNREFUSED'));
    return globalThis.fetch(url, init);
  };
  const app = createApp({ config: t.config, db: t.db, cache: t.cache, usage: t.usage, github: client, router, logger: t.logger, fetchImpl: aiFetch });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, { method = 'GET', body, headers = {} } = {}) => {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
    return { status: res.status, body: await res.json().catch(() => null), headers: res.headers };
  };
  return { ...t, call, ghFetch, llmFetch, close: () => server.close(), router, client };
}

test('POST /api/discovery/search returns ranked candidates, a plan, and an honest coverage report', async () => {
  const s = await boot();
  try {
    const r = await s.call('/api/discovery/search', { method: 'POST', body: { project: IDEA } });
    assert.equal(r.status, 200);
    assert.ok(r.body.projectId);
    assert.equal(r.body.candidates.length, 2);
    assert.equal(r.body.candidates[0].fullName, 'acme/plant-doctor');
    assert.equal(r.body.candidates[0].readme.status, 'ok');
    assert.equal(r.body.coverage.sources[0].name, 'github');
    assert.ok(r.body.coverage.notes.some((n) => /does not cover every repository/i.test(n)));
    assert.equal(r.body.planner.llm.used, true);
    assert.ok(r.body.planner.queries.some((q) => q.source === 'llm-suggestion'), 'model suggestion merged as a suggestion');
    assert.ok(r.body.candidates.every((c) => c.provenance.search.includes('network')), 'provenance says live');
  } finally {
    s.close();
  }
});

test('the project input is saved before external calls and can be fetched back', async () => {
  const s = await boot();
  try {
    const r = await s.call('/api/discovery/search', { method: 'POST', body: { project: IDEA } });
    const p = await s.call(`/api/projects/${r.body.projectId}`);
    assert.equal(p.status, 200);
    assert.equal(p.body.input.name, 'CropGuard');
    assert.deepEqual(p.body.input.features, IDEA.features);
    assert.equal((await s.call('/api/projects/00000000-0000-4000-8000-000000000000')).status, 404);
  } finally {
    s.close();
  }
});

test('GitHub fully down: 503 with a retryable error, the saved projectId, and the preserved input', async () => {
  const s = await boot({ github: { handler: () => Promise.reject(new TypeError('fetch failed')) } });
  try {
    const r = await s.call('/api/discovery/search', { method: 'POST', body: { project: IDEA, options: { useLlm: false } } });
    assert.equal(r.status, 503);
    assert.equal(r.body.error.retryable, true);
    assert.ok(r.body.projectId, 'input was preserved under a project id');
    assert.equal(r.body.coverage.sources[0].status, 'failed');
    const saved = await s.call(`/api/projects/${r.body.projectId}`);
    assert.equal(saved.body.input.description, IDEA.description);
  } finally {
    s.close();
  }
});

test('GitHub rate limited with nothing cached: 503 github_rate_limit including the reset time', async () => {
  const s = await boot({ github: { handler: () => ({ status: 403, body: { message: 'API rate limit exceeded' }, headers: rateHeaders({ remaining: 0, reset: 1_700_003_600, resource: 'search' }) }) } });
  try {
    const r = await s.call('/api/discovery/search', { method: 'POST', body: { project: IDEA, options: { useLlm: false } } });
    assert.equal(r.status, 503);
    assert.equal(r.body.error.code, 'github_rate_limit');
    assert.ok(r.body.error.resetAt);
    assert.equal(r.body.coverage.rateLimited, true);
  } finally {
    s.close();
  }
});

test('all LLM providers down: discovery still works with the rule-based plan and says why the model was not used', async () => {
  const s = await boot({ llm: { handler: () => ({ status: 503, body: { error: { message: 'overloaded' } } }) } });
  try {
    const r = await s.call('/api/discovery/search', { method: 'POST', body: { project: IDEA } });
    assert.equal(r.status, 200);
    assert.equal(r.body.planner.llm.used, false);
    assert.equal(r.body.planner.llm.reason, 'all_providers_unavailable');
    assert.ok(r.body.candidates.length > 0);
    assert.ok(r.body.planner.queries.every((q) => q.source === 'rule'));
  } finally {
    s.close();
  }
});

test('input validation: short input, bad URLs, wrong types and oversized bodies get clear 4xx errors', async () => {
  const s = await boot();
  try {
    const short = await s.call('/api/discovery/search', { method: 'POST', body: { project: { name: 'x' } } });
    assert.equal(short.status, 400);
    assert.equal(short.body.error.code, 'validation_error');

    const badUrl = await s.call('/api/discovery/search', { method: 'POST', body: { project: { ...IDEA, repoUrl: 'https://evil.example.com/a/b' } } });
    assert.equal(badUrl.status, 400);
    assert.equal(s.ghFetch.calls.length, 0, 'rejected before any GitHub request');

    assert.equal((await s.call('/api/discovery/search', { method: 'POST', body: { project: { ...IDEA, description: 42 } } })).status, 400);
    assert.equal((await s.call('/api/discovery/search', { method: 'POST', body: '{not json' })).status, 400);
    assert.equal((await s.call('/api/discovery/search', { method: 'POST', body: { project: { ...IDEA, description: 'x'.repeat(300_000) } } })).status, 413);
    assert.equal((await s.call('/api/nope')).status, 404);
  } finally {
    s.close();
  }
});

test('own repository URL: fetched (metadata + README), excluded from candidates, never cloned', async () => {
  const s = await boot({
    github: {
      handler: (url) => {
        const u = new URL(url);
        if (u.pathname === '/search/repositories') return { body: { items: [repoItem(1, 'me/cropguard', { description: 'crop disease' }), repoItem(2, 'other/plant', { description: 'crop disease' })] }, headers: rateHeaders({ limit: 30, remaining: 20, resource: 'search' }) };
        if (u.pathname === '/repos/me/cropguard') return { body: repoItem(1, 'me/cropguard', { description: 'my project' }), headers: rateHeaders() };
        if (u.pathname.endsWith('/readme')) return { text: '# mine', headers: rateHeaders() };
        return { status: 404, body: {}, headers: rateHeaders() };
      },
    },
  });
  try {
    const r = await s.call('/api/discovery/search', { method: 'POST', body: { project: { ...IDEA, repoUrl: 'https://github.com/me/cropguard' }, options: { useLlm: false } } });
    assert.equal(r.status, 200);
    assert.equal(r.body.ownRepo.fullName, 'me/cropguard');
    assert.deepEqual(r.body.candidates.map((c) => c.fullName), ['other/plant']);
  } finally {
    s.close();
  }
});

test('repeating a search spends no further GitHub requests (cache-first)', async () => {
  const s = await boot();
  try {
    await s.call('/api/discovery/search', { method: 'POST', body: { project: IDEA, options: { useLlm: false } } });
    const before = s.ghFetch.calls.length;
    const again = await s.call('/api/discovery/search', { method: 'POST', body: { project: IDEA, options: { useLlm: false } } });
    assert.equal(s.ghFetch.calls.length, before);
    assert.ok(again.body.candidates.every((c) => c.provenance.search.includes('cache')), 'labelled as cached');
  } finally {
    s.close();
  }
});

test('GET /api/health reports each service honestly, including AI service down', async () => {
  const up = await boot();
  const down = await boot({ aiUp: false, env: { GROQ_API_KEY: '', GEMINI_API_KEY: '', DEEPSEEK_API_KEY: '' } });
  try {
    const a = await up.call('/api/health');
    assert.equal(a.body.services.aiService.ok, true);
    assert.equal(a.body.services.github.state, 'unverified', 'no GitHub call yet, so not claimed healthy');
    assert.equal(a.body.services.llm.ok, true);

    const b = await down.call('/api/health');
    assert.equal(b.body.services.aiService.ok, false);
    assert.equal(b.body.services.llm.ok, false);
    assert.ok(b.body.services.llm.providers.every((p) => p.configured === false));
  } finally {
    up.close();
    down.close();
  }
});

test('GET /api/settings and health never contain any secret', async () => {
  const s = await boot();
  try {
    await s.call('/api/discovery/search', { method: 'POST', body: { project: IDEA } });
    const blob = JSON.stringify([(await s.call('/api/settings')).body, (await s.call('/api/health')).body]);
    for (const secret of [TEST_GITHUB_TOKEN, TEST_GROQ_KEY, TEST_GEMINI_KEY]) assert.ok(!blob.includes(secret));
    const settings = (await s.call('/api/settings')).body;
    assert.equal(settings.github.tokenConfigured, true);
    assert.equal(settings.llm.providers.length, 3);
    assert.ok(settings.llm.tasks.find((t) => t.name === 'final_report'));
  } finally {
    s.close();
  }
});

test('POST /api/settings/test-provider reports success and typed failures', async () => {
  const ok = await boot();
  const bad = await boot({ llm: { handler: () => ({ status: 401, body: { error: { message: `Invalid key ${TEST_GROQ_KEY}` } } }) } });
  try {
    const good = await ok.call('/api/settings/test-provider', { method: 'POST', body: { provider: 'groq' } });
    assert.equal(good.body.ok, true);
    const fail = await bad.call('/api/settings/test-provider', { method: 'POST', body: { provider: 'groq' } });
    assert.equal(fail.body.ok, false);
    assert.equal(fail.body.errorKind, 'auth');
    assert.ok(!JSON.stringify(fail.body).includes(TEST_GROQ_KEY));
    assert.equal((await ok.call('/api/settings/test-provider', { method: 'POST', body: { provider: 'groq', tier: 'huge' } })).status, 400);
  } finally {
    ok.close();
    bad.close();
  }
});

test('POST /api/settings/github/refresh reads limits and says it used one request', async () => {
  const s = await boot();
  try {
    const r = await s.call('/api/settings/github/refresh', { method: 'POST' });
    assert.equal(r.status, 200);
    assert.match(r.body.note, /one GitHub API call/i);
    assert.equal(r.body.status.resources.core.remaining, 4999);
  } finally {
    s.close();
  }
});

test('expensive endpoints are rate limited per client', async () => {
  const s = await boot({ github: { handler: () => ({ body: { items: [] }, headers: rateHeaders({ limit: 30, remaining: 20, resource: 'search' }) }) } });
  try {
    let last;
    for (let i = 0; i < 14; i += 1) last = await s.call('/api/discovery/search', { method: 'POST', body: { project: IDEA, options: { useLlm: false, fetchReadmes: false } } });
    assert.equal(last.status, 429);
    assert.equal(last.body.error.code, 'too_many_requests');
    assert.ok(last.headers.get('retry-after'));
  } finally {
    s.close();
  }
});

test('CORS: only the configured frontend origin is allowed', async () => {
  const s = await boot();
  try {
    const ok = await s.call('/api/health', { headers: { Origin: 'http://localhost:5173' } });
    assert.equal(ok.headers.get('access-control-allow-origin'), 'http://localhost:5173');
    const evil = await s.call('/api/health', { headers: { Origin: 'https://evil.example.com' } });
    assert.equal(evil.headers.get('access-control-allow-origin'), null);
  } finally {
    s.close();
  }
});

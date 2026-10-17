import test from 'node:test';
import assert from 'node:assert/strict';
import { GitHubClient } from '../src/github/client.js';
import { buildQueryPlan, discoverRepositories, fetchRepositoryByUrl } from '../src/github/discovery.js';
import { fakeFetch, makeTestEnv, rateHeaders, repoItem } from './helpers.js';

const PROJECT = {
  name: 'CropGuard',
  description: 'Detect crop diseases from leaf photos and recommend local treatments',
  problem: 'Farmers lose yield because plant diseases are identified too late',
  targetUsers: 'smallholder farmers',
  features: ['leaf image disease classification', 'weather based risk alerts'],
  techStack: 'PyTorch',
};

function setup(handler, env) {
  const t = makeTestEnv({ env });
  const fetchImpl = fakeFetch(handler);
  const client = new GitHubClient({
    config: t.config,
    cache: t.cache,
    usage: t.usage,
    fetchImpl,
    now: t.clock.now,
    sleep: async (ms) => t.clock.advance(ms),
  });
  return { ...t, client, fetchImpl };
}

const searchHeaders = rateHeaders({ limit: 30, remaining: 20, resource: 'search' });

function standardHandler(searchResults = {}, readmes = {}) {
  return (url) => {
    const u = new URL(url);
    if (u.pathname === '/search/repositories') {
      const q = u.searchParams.get('q');
      const items = searchResults[q] ?? searchResults['*'] ?? [];
      return { body: { total_count: items.length, incomplete_results: false, items }, headers: searchHeaders };
    }
    const m = u.pathname.match(/^\/repos\/([^/]+\/[^/]+)\/readme$/);
    if (m) {
      const text = readmes[m[1]];
      return text === undefined ? { status: 404, body: { message: 'Not Found' }, headers: rateHeaders() } : { text, headers: rateHeaders() };
    }
    return { status: 404, body: {}, headers: rateHeaders() };
  };
}

test('discovery dedupes repositories found by several queries and merges their provenance', async () => {
  const shared = repoItem(1, 'acme/plant-doctor', { description: 'crop disease detection from leaf images', topics: ['crop', 'disease'] });
  const only = repoItem(2, 'acme/weather-alerts', { description: 'weather risk alerts for farmers' });
  const { client, config } = setup(standardHandler({ '*': [shared, only] }, { 'acme/plant-doctor': '# Plant Doctor\nDetects disease.', 'acme/weather-alerts': '# Weather\nAlerts.' }));
  const plan = buildQueryPlan(PROJECT);
  const out = await discoverRepositories({ client, config, project: PROJECT, plan });

  const ids = out.candidates.map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length, 'no duplicates');
  assert.equal(out.candidates.length, 2);
  const plant = out.candidates.find((c) => c.id === 1);
  assert.ok(plant.matchedQueries.length > 1, 'matched by multiple queries');
  assert.equal(out.candidates[0].fullName, 'acme/plant-doctor', 'better overlap ranks first');
  assert.equal(plant.readme.status, 'ok');
  assert.ok(out.coverage.complete);
  assert.equal(out.coverage.candidatesWithReadme, 2);
});

test('repeating the same discovery is served from cache (no extra GitHub requests)', async () => {
  const { client, config, fetchImpl } = setup(standardHandler({ '*': [repoItem(1, 'a/b', { description: 'crop disease' })] }, { 'a/b': '# hi' }));
  const plan = buildQueryPlan(PROJECT);
  await discoverRepositories({ client, config, project: PROJECT, plan });
  const after1 = fetchImpl.calls.length;
  const second = await discoverRepositories({ client, config, project: PROJECT, plan });
  assert.equal(fetchImpl.calls.length, after1, 'second run made zero network calls');
  assert.equal(second.coverage.queriesFromCache, second.coverage.queriesExecuted);
});

function emptySearchSetup() {
  const seen = [];
  const s = setup((url) => {
    const u = new URL(url);
    if (u.pathname === '/search/repositories') {
      seen.push(u.searchParams.get('q'));
      return { body: { total_count: 0, items: [] }, headers: searchHeaders };
    }
    return { status: 404, body: {}, headers: rateHeaders() };
  });
  return { ...s, seen };
}

test('thin results trigger relaxed retries only after all planned queries ran, within the budget', async () => {
  const { client, config, seen } = emptySearchSetup();
  const plan = buildQueryPlan(PROJECT);
  const out = await discoverRepositories({ client, config, project: PROJECT, plan, maxSearchRequests: 8 });
  assert.ok(seen.length <= 8, `used ${seen.length} search calls`);
  assert.equal(out.coverage.queriesSkipped, 0, 'every planned query ran');
  const firstRelaxed = out.queries.findIndex((q) => q.purpose.endsWith('-relaxed'));
  assert.ok(firstRelaxed >= plan.length, 'relaxed variants come after all planned queries');
  assert.equal(out.candidates.length, 0);
  assert.ok(out.coverage.notes.some((n) => /does not prove/i.test(n)), 'empty result is not reported as proof of uniqueness');
});

test('a small request budget skips planned queries and says so in coverage', async () => {
  const { client, config, seen } = emptySearchSetup();
  const plan = buildQueryPlan(PROJECT);
  const out = await discoverRepositories({ client, config, project: PROJECT, plan, maxSearchRequests: 2 });
  assert.equal(seen.length, 2);
  assert.equal(out.coverage.queriesSkipped, plan.length - 2);
  assert.equal(out.coverage.complete, false);
  assert.equal(out.coverage.sources[0].status, 'partial');
});

test('rate limit mid-run stops further calls and reports partial coverage with the results gathered so far', async () => {
  let n = 0;
  const { client, config, fetchImpl } = setup((url) => {
    const u = new URL(url);
    if (u.pathname === '/search/repositories') {
      n += 1;
      if (n >= 2) return { status: 403, body: { message: 'API rate limit exceeded' }, headers: rateHeaders({ remaining: 0, reset: 1_700_003_600, resource: 'search' }) };
      return { body: { total_count: 1, items: [repoItem(1, 'a/b', { description: 'crop disease' })] }, headers: searchHeaders };
    }
    return { status: 404, body: {}, headers: rateHeaders() };
  });
  const plan = buildQueryPlan(PROJECT);
  const out = await discoverRepositories({ client, config, project: PROJECT, plan });
  assert.equal(out.candidates.length, 1, 'keeps what it found');
  assert.equal(out.coverage.rateLimited, true);
  assert.equal(out.coverage.complete, false);
  assert.ok(out.coverage.rateLimitResetAt);
  assert.equal(out.coverage.sources[0].status, 'partial');
  const searchCalls = fetchImpl.calls.filter((c) => c.url.includes('/search/repositories')).length;
  assert.equal(searchCalls, 2, 'stopped hammering GitHub after the limit');
  assert.ok(out.coverage.queriesSkipped >= 1);
});

test('all searches failing yields a failed source, not a crash', async () => {
  const { client, config } = setup(() => {
    throw new TypeError('fetch failed');
  });
  const out = await discoverRepositories({ client, config, project: PROJECT, plan: buildQueryPlan(PROJECT) });
  assert.equal(out.candidates.length, 0);
  assert.equal(out.coverage.sources[0].status, 'failed');
  assert.equal(out.coverage.complete, false);
  assert.ok(out.stoppedBecause);
});

test("the user's own repository is excluded from candidates", async () => {
  const { client, config } = setup(standardHandler({ '*': [repoItem(1, 'me/cropguard', { description: 'crop disease' }), repoItem(2, 'other/plant', { description: 'crop disease' })] }));
  const out = await discoverRepositories({ client, config, project: PROJECT, plan: buildQueryPlan(PROJECT), excludeFullName: 'Me/CropGuard', fetchReadmes: false });
  assert.deepEqual(out.candidates.map((c) => c.fullName), ['other/plant']);
});

test('missing README is recorded as missing, not an error', async () => {
  const { client, config } = setup(standardHandler({ '*': [repoItem(1, 'a/b', { description: 'crop disease' })] }, {}));
  const out = await discoverRepositories({ client, config, project: PROJECT, plan: buildQueryPlan(PROJECT) });
  assert.equal(out.candidates[0].readme.status, 'missing');
  assert.equal(out.coverage.readmesFailed, 0);
});

test('fetchRepositoryByUrl validates the URL before any request and returns repo + README', async () => {
  const { client, config, fetchImpl } = setup((url) => {
    const u = new URL(url);
    if (u.pathname === '/repos/o/r') return { body: repoItem(9, 'o/r', { description: 'mine' }), headers: rateHeaders() };
    if (u.pathname === '/repos/o/r/readme') return { text: '# Mine', headers: rateHeaders() };
    return { status: 404, body: {}, headers: rateHeaders() };
  });
  await assert.rejects(fetchRepositoryByUrl({ client, config, url: 'https://evil.example.com/o/r' }), { name: 'ValidationError' });
  assert.equal(fetchImpl.calls.length, 0, 'invalid URL made no request');
  const { repo } = await fetchRepositoryByUrl({ client, config, url: 'https://github.com/o/r' });
  assert.equal(repo.fullName, 'o/r');
  assert.equal(repo.readme.status, 'ok');
});

test('private repositories are rejected', async () => {
  const { client, config } = setup(() => ({ body: { ...repoItem(9, 'o/r'), private: true }, headers: rateHeaders() }));
  await assert.rejects(fetchRepositoryByUrl({ client, config, url: 'https://github.com/o/r' }), (e) => e.kind === 'not_found');
});

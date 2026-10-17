import test from 'node:test';
import assert from 'node:assert/strict';
import { GitHubClient } from '../src/github/client.js';
import { fakeFetch, makeTestEnv, rateHeaders, TEST_GITHUB_TOKEN } from './helpers.js';

function setup({ env, handler } = {}) {
  const t = makeTestEnv({ env });
  const fetchImpl = fakeFetch(handler ?? (() => ({ body: { ok: true }, headers: rateHeaders({ etag: 'W/"abc"' }) })));
  const sleeps = [];
  const client = new GitHubClient({
    config: t.config,
    cache: t.cache,
    usage: t.usage,
    fetchImpl,
    now: t.clock.now,
    sleep: async (ms) => {
      sleeps.push(ms);
      t.clock.advance(ms);
    },
  });
  return { ...t, client, fetchImpl, sleeps };
}

const OPTS = { ttlMs: 60_000, kind: 'test' };

test('second identical request is served from cache without touching the network', async () => {
  const { client, fetchImpl } = setup();
  const a = await client.request('/repos/a/b', OPTS);
  const b = await client.request('/repos/a/b', OPTS);
  assert.equal(a.source, 'network');
  assert.equal(b.source, 'cache');
  assert.equal(fetchImpl.calls.length, 1);
});

test('token is sent as a Bearer header, and omitted when not configured', async () => {
  const withToken = setup();
  await withToken.client.request('/repos/a/b', OPTS);
  assert.equal(withToken.fetchImpl.calls[0].init.headers.Authorization, `Bearer ${TEST_GITHUB_TOKEN}`);

  const without = setup({ env: { WORKSPACE_GITHUB_TOKEN: '' } });
  await without.client.request('/repos/a/b', OPTS);
  assert.equal(without.fetchImpl.calls[0].init.headers.Authorization, undefined);
  assert.equal(without.client.searchIntervalMs, 6500);
});

test('stale entry is revalidated with If-None-Match and a 304 reuses the cached body', async () => {
  const { client, fetchImpl, clock } = setup({
    handler: (url, init) =>
      init.headers['If-None-Match'] ? { status: 304, headers: rateHeaders() } : { body: { v: 1 }, headers: rateHeaders({ etag: 'W/"e1"' }) },
  });
  await client.request('/repos/a/b', OPTS);
  clock.advance(120_000);
  const r = await client.request('/repos/a/b', OPTS);
  assert.equal(r.source, 'revalidated');
  assert.deepEqual(r.data, { v: 1 });
  assert.equal(fetchImpl.calls[1].init.headers['If-None-Match'], 'W/"e1"');
  assert.equal(client.status().requests.revalidated, 1);
});

test('primary rate limit: error is typed, further calls make no request, stale cache is served', async () => {
  let limited = false;
  const { client, fetchImpl, clock } = setup({
    handler: () =>
      limited
        ? { status: 403, body: { message: 'API rate limit exceeded' }, headers: rateHeaders({ remaining: 0, reset: 1_700_003_600 }) }
        : { body: { v: 1 }, headers: rateHeaders() },
  });
  await client.request('/repos/a/stale', OPTS); // cached
  clock.advance(120_000); // now stale
  limited = true;

  const stale = await client.request('/repos/a/stale', OPTS);
  assert.equal(stale.source, 'stale-cache');
  assert.equal(stale.stale, true);

  const callsBefore = fetchImpl.calls.length;
  await assert.rejects(client.request('/repos/a/never-cached', OPTS), (e) => e.kind === 'rate_limit' && e.resetAt > 0);
  assert.equal(fetchImpl.calls.length, callsBefore, 'blocked client must not hit the network again');
});

test('secondary rate limit honours retry-after and blocks further requests', async () => {
  const { client, fetchImpl } = setup({
    handler: () => ({ status: 403, body: { message: 'You have exceeded a secondary rate limit.' }, headers: { 'retry-after': '30' } }),
  });
  await assert.rejects(client.request('/repos/x/y', OPTS), (e) => e.kind === 'rate_limit' && e.retryAfterMs === 30_000);
  await assert.rejects(client.request('/repos/x/z', OPTS), (e) => e.kind === 'rate_limit');
  assert.equal(fetchImpl.calls.length, 1);
  assert.ok(client.status().blockedUntil);
});

test('quota floor: stops calling the core API when fewer than GITHUB_MIN_REMAINING requests remain', async () => {
  const { client, fetchImpl } = setup({
    env: { GITHUB_MIN_REMAINING: '25' },
    handler: () => ({ body: { ok: 1 }, headers: rateHeaders({ remaining: 20, reset: 1_700_003_600 }) }),
  });
  await client.request('/repos/a/one', OPTS); // learns remaining=20 from headers
  await assert.rejects(client.request('/repos/a/two', OPTS), (e) => e.kind === 'rate_limit');
  assert.equal(fetchImpl.calls.length, 1);
});

test('errors are classified: 401 auth, 404 not_found, 422 validation, 5xx server, bad JSON invalid_response', async () => {
  const cases = [
    [401, 'auth'],
    [404, 'not_found'],
    [422, 'validation'],
    [503, 'server'],
  ];
  for (const [status, kind] of cases) {
    const { client } = setup({ handler: () => ({ status, body: { message: 'nope' } }) });
    await assert.rejects(client.request('/x', OPTS), (e) => e.kind === kind, `${status} -> ${kind}`);
  }
  const bad = setup({ handler: () => ({ status: 200, text: '<html>not json</html>' }) });
  await assert.rejects(bad.client.request('/x', OPTS), (e) => e.kind === 'invalid_response');
});

test('network failure is typed and falls back to stale cache when available', async () => {
  let down = false;
  const { client, clock } = setup({
    handler: () => {
      if (down) throw new TypeError('fetch failed');
      return { body: { v: 1 }, headers: rateHeaders() };
    },
  });
  await client.request('/repos/a/b', OPTS);
  clock.advance(120_000);
  down = true;
  assert.equal((await client.request('/repos/a/b', OPTS)).source, 'stale-cache');
  await assert.rejects(client.request('/repos/c/d', OPTS), (e) => e.kind === 'network');
});

test('search calls are spaced to respect the 30/min limit (authenticated)', async () => {
  const { client, sleeps } = setup({ handler: () => ({ body: { items: [] }, headers: rateHeaders({ limit: 30, remaining: 29, resource: 'search' }) }) });
  const s = { ...OPTS, resource: 'search' };
  await client.request('/search/repositories', { ...s, params: { q: 'one' } });
  await client.request('/search/repositories', { ...s, params: { q: 'two' } });
  assert.ok(sleeps.some((ms) => ms >= 2000), `expected a ~2.1s wait, got ${JSON.stringify(sleeps)}`);
});

test('concurrent identical requests share one network call', async () => {
  const { client, fetchImpl } = setup({
    handler: async () => {
      await new Promise((r) => setTimeout(r, 15));
      return { body: { v: 1 }, headers: rateHeaders() };
    },
  });
  await Promise.all([client.request('/repos/a/b', OPTS), client.request('/repos/a/b', OPTS), client.request('/repos/a/b', OPTS)]);
  assert.equal(fetchImpl.calls.length, 1);
});

test('the token never appears in usage logs or status output', async () => {
  const { client, usage, db } = setup({ handler: () => ({ status: 403, body: { message: `bad credentials ${TEST_GITHUB_TOKEN}` } }) });
  await assert.rejects(client.request('/x', OPTS));
  const rows = JSON.stringify(db.prepare('SELECT * FROM usage_log').all()) + JSON.stringify(usage.recent()) + JSON.stringify(client.status());
  assert.ok(!rows.includes(TEST_GITHUB_TOKEN));
});

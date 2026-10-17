import test from 'node:test';
import assert from 'node:assert/strict';
import { parseGitHubRepoUrl } from '../src/github/repoUrl.js';
import { cleanReadme, extractKeywords, sanitizeQueryText } from '../src/github/text.js';
import { buildQueryPlan, mergeSuggestedQueries } from '../src/github/discovery.js';
import { Cache } from '../src/cache.js';
import { openDatabase } from '../src/db.js';
import { makeClock } from './helpers.js';

test('parseGitHubRepoUrl accepts normal repository URLs', () => {
  assert.equal(parseGitHubRepoUrl('https://github.com/facebook/react').fullName, 'facebook/react');
  assert.equal(parseGitHubRepoUrl('github.com/facebook/react.git').canonicalUrl, 'https://github.com/facebook/react');
  assert.equal(parseGitHubRepoUrl('https://github.com/vercel/next.js/tree/canary/packages').repo, 'next.js');
});

test('parseGitHubRepoUrl rejects other hosts, credentials, ports and traversal', () => {
  for (const bad of [
    'https://gitlab.com/a/b',
    'https://github.com.evil.com/a/b',
    'https://user:pw@github.com/a/b',
    'https://github.com:8443/a/b',
    'https://github.com/onlyowner',
    'https://github.com/a/..',
    'ftp://github.com/a/b',
    'javascript:alert(1)',
    '',
    'https://github.com/a b/c',
  ]) {
    assert.throws(() => parseGitHubRepoUrl(bad), { name: 'ValidationError' }, bad);
  }
});

test('sanitizeQueryText strips qualifiers, operators and symbols from model-suggested queries', () => {
  assert.equal(sanitizeQueryText('crop disease user:octocat AND "image" detection OR repo:foo/bar'), 'crop disease image detection');
  assert.equal(sanitizeQueryText('in:readme stars:>1000 plant (leaf) scanner'), 'plant leaf scanner');
  assert.equal(sanitizeQueryText(42), '');
  assert.ok(sanitizeQueryText('a '.repeat(100) + 'word').split(' ').length <= 8);
});

test('extractKeywords drops stopwords and keeps domain terms', () => {
  const kw = extractKeywords('An AI-powered platform that detects crop disease from leaf images for farmers', 6);
  assert.ok(kw.includes('crop'));
  assert.ok(kw.includes('disease'));
  assert.ok(!kw.includes('platform'));
  assert.ok(!kw.includes('that'));
});

test('buildQueryPlan produces distinct, sanitized, multi-purpose queries', () => {
  const plan = buildQueryPlan({
    name: 'CropGuard',
    description: 'Detect crop diseases from leaf photos and recommend local treatments',
    problem: 'Farmers lose yield because plant diseases are identified too late',
    targetUsers: 'smallholder farmers in India',
    features: ['leaf image disease classification', 'weather based risk alerts', 'local language treatment advice'],
    techStack: 'PyTorch, React',
  });
  assert.ok(plan.length >= 4 && plan.length <= 6);
  assert.equal(new Set(plan.map((p) => p.q.toLowerCase())).size, plan.length, 'queries are unique');
  for (const p of plan) {
    assert.ok(!p.q.includes(':'), 'no qualifiers');
    assert.ok(p.q.length <= 120);
  }
  const purposes = new Set(plan.map((p) => p.purpose));
  assert.ok(purposes.has('problem') && purposes.has('feature'));
});

test('mergeSuggestedQueries sanitizes, dedupes and caps model suggestions', () => {
  const base = [{ q: 'crop disease detection', purpose: 'problem', source: 'rule', relaxed: 'crop disease' }];
  const merged = mergeSuggestedQueries(base, [
    'crop disease detection', // duplicate
    'plant leaf classifier user:evil',
    { q: 'agri advisory chatbot', purpose: 'capability' },
    'x', // too short
    12345, // wrong type
  ]);
  assert.deepEqual(merged.map((m) => m.q), ['crop disease detection', 'plant leaf classifier', 'agri advisory chatbot']);
  assert.equal(merged[1].source, 'llm-suggestion');
});

test('cleanReadme removes badges/comments and truncates', () => {
  const md = '<!-- hidden -->\n# Title\n![badge](http://x/y.svg)\n\n\n\nBody text '.concat('word '.repeat(500));
  const out = cleanReadme(md, 200);
  assert.ok(!out.text.includes('badge') && !out.text.includes('hidden'));
  assert.equal(out.truncated, true);
  assert.ok(out.text.length <= 220);
  assert.equal(out.totalChars, md.length);
});

test('cleanReadme drops code, HTML, link URLs and boilerplate sections but keeps what the project does', () => {
  const md = [
    '# LeafScan', '[![CI](https://x/ci.svg)](https://x/ci) [![npm](https://x/n.svg)](https://x)',
    '<p align="center"><b>Detect crop disease</b> from photos.</p>',
    'See the [docs](https://example.com/docs) for more.',
    '## Features', '- Leaf photo classification', '- Offline mode',
    '## Installation', '```bash', 'npm install leafscan', '```', '### From source', 'Clone it.',
    '## How it works', 'A CNN classifies the image.', '```python', 'model.predict(x)', '```',
    '## License', 'MIT', '## Contributing', 'PRs welcome.',
    '[docs]: https://example.com',
  ].join('\n');
  const { text } = cleanReadme(md, 8000);
  for (const keep of ['# LeafScan', 'Detect crop disease from photos.', 'See the docs for more.', 'Leaf photo classification', 'Offline mode', 'How it works', 'A CNN classifies the image.']) assert.ok(text.includes(keep), `kept: ${keep}`);
  for (const gone of ['npm install', 'From source', 'Clone it', 'model.predict', 'MIT', 'PRs welcome', 'https://', '<p', 'ci.svg']) assert.ok(!text.includes(gone), `dropped: ${gone}`);
});

test('Cache: TTL, stale entries stay readable, touch extends, singleFlight coalesces', async () => {
  const clock = makeClock();
  const cache = new Cache(openDatabase(':memory:'), { now: clock.now });
  cache.set('k', { a: 1 }, { ttlMs: 1000, kind: 't', etag: 'W/"1"' });
  assert.equal(cache.get('k').stale, false);
  clock.advance(1500);
  const stale = cache.get('k');
  assert.equal(stale.stale, true);
  assert.deepEqual(stale.value, { a: 1 });
  assert.equal(stale.etag, 'W/"1"');
  cache.touch('k', 1000);
  assert.equal(cache.get('k').stale, false);

  let calls = 0;
  const slow = () => new Promise((r) => setTimeout(() => r(++calls), 20));
  const [x, y] = await Promise.all([cache.singleFlight('sf', slow), cache.singleFlight('sf', slow)]);
  assert.equal(calls, 1);
  assert.equal(x, y);
});

test('Cache persists to SQLite and survives a fresh in-memory layer', () => {
  const clock = makeClock();
  const db = openDatabase(':memory:');
  new Cache(db, { now: clock.now }).set('persist', { ok: true }, { ttlMs: 5000, kind: 'x' });
  const fresh = new Cache(db, { now: clock.now });
  assert.deepEqual(fresh.get('persist').value, { ok: true });
});

test('buildQueryPlan does not waste terms: no singular/plural duplicates, and the product name is not searched', () => {
  const plan = buildQueryPlan({
    name: 'CropGuard',
    description: 'Detect crop diseases from leaf photos using a CNN',
    problem: 'Farmers lose yield because plant diseases are identified too late',
    features: ['leaf image disease classification', 'weather based risk alerts'],
  });
  for (const { q } of plan) {
    const words = q.toLowerCase().split(' ');
    assert.ok(!(words.includes('disease') && words.includes('diseases')), `duplicate stem in "${q}"`);
    assert.ok(!words.includes('cropguard'), `product name leaked into "${q}"`);
  }
});

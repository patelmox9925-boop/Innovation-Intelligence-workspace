// Live smoke test against YOUR running backend (`npm run dev` first). Uses the keys in your .env,
// which stay on the server: this script only calls the backend and never sees or prints a key.
//
// What it spends: ~1 small request per configured LLM provider, 1 GitHub rate-limit read,
// and one small discovery search (cached, so the repeat costs nothing).
const BASE = process.env.API_URL ?? 'http://127.0.0.1:3001';
const results = [];
const mark = (ok, name, detail = '') => {
  results.push({ ok, name });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  -  ${detail}` : ''}`);
};

async function api(path, body) {
  const res = await fetch(BASE + path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json().catch(() => null) };
}

console.log(`Smoke test against ${BASE}\n`);

let health;
try {
  health = await api('/api/health');
} catch {
  console.log('FAIL  Backend is not reachable. Start it with: npm run dev');
  process.exit(1);
}
mark(health.status === 200, 'Backend health');
mark(Boolean(health.body?.services?.aiService?.ok), 'AI service reachable', health.body?.services?.aiService?.ok ? '' : 'start it with npm run dev:ai');

// LLM providers: one tiny live call each.
for (const p of health.body?.services?.llm?.providers ?? []) {
  if (!p.configured) {
    console.log(`SKIP  ${p.id}: no API key in .env`);
    continue;
  }
  if (!p.enabled) {
    console.log(`SKIP  ${p.id}: disabled (paid provider; enable it in .env only if you want to spend)`);
    continue;
  }
  const r = await api('/api/settings/test-provider', { provider: p.id, tier: 'fast' });
  mark(r.body?.ok === true, `LLM ${p.id} (${r.body?.model ?? '?'})`, r.body?.ok ? `${r.body.latencyMs} ms` : `${r.body?.errorKind}: ${r.body?.message}`);
}

// GitHub: read limits (1 request), then a small discovery run twice to prove the cache works.
const gh = await api('/api/settings/github/refresh', {});
if (gh.body?.ok) {
  const core = gh.body.status.resources?.core;
  const search = gh.body.status.resources?.search;
  mark(true, `GitHub reachable (token ${gh.body.status.tokenConfigured ? 'configured' : 'NOT configured'})`, `core ${core?.remaining}/${core?.limit}, search ${search?.remaining}/${search?.limit}`);
} else {
  mark(false, 'GitHub reachable', gh.body?.error?.message ?? `HTTP ${gh.status}`);
}

const sample = {
  project: {
    name: 'Smoke test idea',
    description: 'A tool that detects duplicate hackathon project ideas by comparing proposals with existing GitHub repositories',
    problem: 'Teams unknowingly rebuild projects that already exist',
    features: ['semantic similarity search', 'feature overlap report'],
  },
  options: { maxRepos: 3, useLlm: true },
};
const first = await api('/api/discovery/search', sample);
if (first.status === 200) {
  const c = first.body.coverage;
  mark(first.body.candidates.length > 0, 'Discovery returned candidates', `${first.body.candidates.length} repos, ${c.queriesExecuted}/${c.queriesPlanned} queries, coverage ${c.complete ? 'complete' : 'PARTIAL'}`);
  console.log(`      query planning: ${first.body.planner.llm.used ? `LLM (${first.body.planner.llm.provider})` : `rule-based only (${first.body.planner.llm.reason})`}`);
  for (const cand of first.body.candidates) console.log(`      - ${cand.fullName}  (${cand.stars} stars, readme ${cand.readme?.status})`);

  const before = (await api('/api/settings')).body.github.requests.network;
  const second = await api('/api/discovery/search', sample);
  const after = (await api('/api/settings')).body.github.requests.network;
  mark(second.status === 200 && after === before, 'Repeat search served from cache', `${after - before} extra GitHub requests`);
} else {
  mark(false, 'Discovery', `${first.body?.error?.code}: ${first.body?.error?.message}`);
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed.`);
process.exit(failed ? 1 : 0);

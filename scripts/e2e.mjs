// End-to-end check of the main flow against a throwaway backend in DEMO MODE (no keys, no network, fictional data).
// Starts its own backend on a spare port. The AI service is optional: without it ranking falls back to GitHub order, which the test accepts.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { ROOT, isWin, killTree } from './lib.mjs';

const PORT = process.env.E2E_PORT || '3999';
const base = `http://127.0.0.1:${PORT}`;
const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join('backend', 'src', 'index.js')], {
  cwd: ROOT, env: { ...process.env, DEMO_MODE: 'true', PORT, AI_SERVICE_URL: process.env.AI_SERVICE_URL || 'http://127.0.0.1:8000' }, stdio: ['ignore', 'pipe', 'pipe'], detached: !isWin,
});
let log = '';
child.stdout.on('data', (d) => (log += d));
child.stderr.on('data', (d) => (log += d));

const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push([true, name]); console.log(`  ok   ${name}`); }
  catch (e) { results.push([false, name]); console.log(`  FAIL ${name}\n       ${e.message}`); throw e; }
};
const ok = (c, m) => { if (!c) throw new Error(m); };
const call = async (p, method = 'GET', body) => {
  const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, body: ct.includes('json') ? await r.json() : await r.text() };
};

async function main() {
  for (let i = 0; i < 40; i++) { try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* not up yet */ } await new Promise((r) => setTimeout(r, 250)); }
  const project = { name: 'CropGuard', description: 'A tool that detects crop diseases from leaf photos and recommends local treatments for farmers.', features: ['Leaf image disease classification', 'Weather based risk alerts', 'Offline mode'] };
  let id, projectId;
  await step('backend is up in demo mode', async () => { const h = await call('/api/health'); ok(h.body.mode === 'demo', 'not in demo mode'); });
  await step('invalid input is rejected with a clear message', async () => { const r = await call('/api/analyses', 'POST', { project: { name: 'x' } }); ok(r.status === 400, `status ${r.status}`); });
  await step('analysis starts (202)', async () => { const r = await call('/api/analyses', 'POST', { project }); ok(r.status === 202, `status ${r.status}`); id = r.body.analysisId; projectId = r.body.projectId; });
  let a;
  await step('analysis finishes with all stages', async () => {
    for (let i = 0; i < 240; i++) { a = (await call(`/api/analyses/${id}`)).body; if (a.status !== 'running') break; await new Promise((r) => setTimeout(r, 500)); }
    ok(a.status === 'completed', `status ${a.status} ${JSON.stringify(a.error)}`);
    ok(a.stages.every((s) => s.status === 'done' || s.id === 'ranking'), 'a stage did not finish');
  });
  await step('results are labelled demo and carry verified evidence', async () => {
    ok(a.result.dataLabel === 'demo', 'missing demo label');
    const c = a.result.candidates.find((x) => x.comparison?.status === 'verified-llm');
    ok(c, 'no verified comparison');
    ok(c.comparison.features.some((f) => f.status === 'both' && f.evidence.length), 'no quote-backed overlap');
  });
  await step('assessment keeps differentiation and coverage separate and never says unique', async () => {
    const as = a.result.assessment; ok(as.differentiation.level && as.searchCoverage.level, 'missing assessment');
    ok(!/\bunique\b/i.test(as.differentiation.label), 'label claims uniqueness');
  });
  await step('gap map has computed priorities', async () => { ok(a.result.gapMap.gaps.some((g) => g.priority > 0), 'no priority'); });
  await step('blueprint is generated and persisted', async () => {
    const b = await call(`/api/analyses/${id}/blueprint`, 'POST', {}); ok(b.status === 200, `status ${b.status}`);
    ok((await call(`/api/analyses/${id}`)).body.blueprint, 'not persisted');
  });
  await step('chat answers and keeps history', async () => {
    const c = await call(`/api/analyses/${id}/chat`, 'POST', { message: 'Which gap first?' }); ok(c.status === 200, `status ${c.status}`);
    ok(c.body.messages.length === 2, 'history length');
  });
  await step('export works (markdown and json)', async () => {
    const md = await call(`/api/analyses/${id}/export`); ok(md.status === 200 && /Innovation gaps/.test(md.body), 'markdown export');
    ok((await call(`/api/analyses/${id}/export?format=json`)).body.id === id, 'json export');
  });
  await step('revision creates a linked analysis and keeps the original', async () => {
    const r = await call(`/api/analyses/${id}/revise`, 'POST', { project: { ...project, name: 'CropGuard v2', features: [...project.features, 'Voice interface'] } });
    ok(r.status === 202 && r.body.revisionOf === id && r.body.projectId !== projectId, 'bad revise response');
    let b; for (let i = 0; i < 240; i++) { b = (await call(`/api/analyses/${r.body.analysisId}`)).body; if (b.status !== 'running') break; await new Promise((x) => setTimeout(x, 500)); }
    ok(b.status === 'completed' && b.result.matrix.features.length === 4, 'revision did not finish');
    ok((await call(`/api/analyses/${id}`)).body.project.name === 'CropGuard', 'original changed');
  });
}

let code = 0;
try { await main(); } catch { code = 1; console.log('\nBackend log tail:\n' + log.split('\n').slice(-8).join('\n')); }
killTree(child);
const failed = results.filter(([p]) => !p).length;
console.log(`\n${results.length - failed}/${results.length} steps passed${code ? ' (stopped at first failure)' : ''}.`);
process.exit(code);

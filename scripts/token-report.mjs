// Token report: how many tokens one analysis sends to the language models, task by task.
//
//   node scripts/token-report.mjs                  offline estimate (demo data, real prompt builders)
//   node scripts/token-report.mjs --save-baseline  also store the result as docs/token-baseline.json
//   node scripts/token-report.mjs --live           real numbers from backend/data/app.db (last 24 h)
//
// Offline mode runs the real pipeline, blueprint and chat code against the demo GitHub data and a metering
// router. Each request is measured the way the real router builds it (system prompt + JSON rule + security
// guard + user content), using the same estimator (characters / 4). Output tokens are the task's budget
// (the worst case you can be billed for), because the demo router does not generate real answers.
// Needs the AI service for realistic evidence; the script starts it if it is not already running.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, venvPython, systemPython, killTree, isWin } from './lib.mjs';

const B = (p) => new URL(`../backend/src/${p}`, import.meta.url).href;
const args = new Set(process.argv.slice(2));
const AI_URL = process.env.AI_SERVICE_URL || 'http://127.0.0.1:8000';

const { buildConfig } = await import(B('config.js'));
const config = buildConfig({ ...process.env, DEMO_MODE: 'true' });

if (args.has('--live')) {
  await live();
  process.exit(0);
}

const { openDatabase } = await import(B('db.js'));
const { Cache } = await import(B('cache.js'));
const { UsageTracker } = await import(B('usage.js'));
const { GitHubClient } = await import(B('github/client.js'));
const { createDemoRouter, fakeGithubFetch, DEMO_EXAMPLE } = await import(B('demo.js'));
const { AnalysisStore } = await import(B('analysis/store.js'));
const { AiClient } = await import(B('ai/client.js'));
const { runAnalysis, DEFAULT_OPTIONS } = await import(B('analysis/pipeline.js'));
const { buildBlueprint } = await import(B('analysis/blueprint.js'));
const { chatTurn } = await import(B('analysis/chat.js'));
const { SECURITY_GUARD, estimateTokens } = await import(B('llm/promptSafety.js'));

const JSON_RULE = 'Respond with a single valid JSON object and nothing else (no markdown fences, no commentary).';
const calls = [];

function meter(inner) {
  return {
    describe: () => inner.describe(),
    async run(req) {
      const policy = config.llm.tasks[req.task];
      const json = req.json ?? policy.json;
      const sys = [req.system?.trim(), json ? JSON_RULE : '', SECURITY_GUARD].filter(Boolean).join('\n\n');
      const convo = req.messages ?? [{ role: 'user', content: req.user ?? '' }];
      const input = estimateTokens([{ role: 'system', content: sys }, ...convo]);
      const output = Math.min(req.maxOutputTokens ?? policy.maxOutputTokens, policy.maxOutputTokens);
      calls.push({ task: req.task, input, output, reasoning: policy.reasoningEffort ?? 'provider default' });
      return inner.run(req);
    },
  };
}

async function ensureAi() {
  try {
    if ((await fetch(`${AI_URL}/health`)).ok) return null;
  } catch { /* not running */ }
  const python = venvPython() ?? systemPython();
  if (!python) throw new Error('Python not found. Run npm run setup.');
  const child = spawn(python, ['-m', 'uvicorn', 'main:app', '--host', '127.0.0.1', '--port', new URL(AI_URL).port || '8000'], { cwd: path.join(ROOT, 'ai-service'), stdio: 'ignore', detached: !isWin });
  for (let i = 0; i < 80; i += 1) {
    await new Promise((r) => setTimeout(r, 250));
    try { if ((await fetch(`${AI_URL}/health`)).ok) return child; } catch { /* starting */ }
  }
  killTree(child);
  throw new Error('AI service did not start.');
}

async function offline() {
  const aiChild = await ensureAi();
  try {
    const db = openDatabase(':memory:');
    const cache = new Cache(db);
    const usage = new UsageTracker(db);
    const github = new GitHubClient({ config, cache, usage, fetchImpl: fakeGithubFetch(), sleep: async () => {} });
    const router = meter(createDemoRouter({ describe: () => ({ providers: [] }) }));
    const store = new AnalysisStore(db);
    const project = { ...DEMO_EXAMPLE };
    const id = store.create('token-report', DEFAULT_OPTIONS);
    const logger = { info() {}, warn() {}, error() {}, debug() {} };
    await runAnalysis({ id, project, options: { ...DEFAULT_OPTIONS }, deps: { store, github, config, router, ai: new AiClient({ baseUrl: AI_URL }), logger, dataLabel: 'demo' } });
    const a = store.get(id);
    if (a.status !== 'completed') throw new Error(`Analysis did not complete: ${JSON.stringify(a.error)}`);
    const { blueprint } = await buildBlueprint({ project, gaps: a.result.gapMap?.gaps ?? [], assessment: a.result.assessment, router });
    // Four chat turns with realistic answer lengths, so history growth is counted.
    const history = [];
    const questions = ['What is the strongest differentiator?', 'Which repo is closest and why?', 'What should the MVP drop?', 'How do I explain this to judges in one line?'];
    for (const q of questions) {
      await chatTurn({ router, project, analysis: { ...a, blueprint }, history, message: q });
      history.push({ role: 'user', content: q }, { role: 'assistant', content: 'x'.repeat(900) });
    }
    return { compared: a.result.candidates.filter((c) => c.comparison).length };
  } finally {
    if (aiChild) killTree(aiChild);
  }
}

function summarize() {
  const byTask = {};
  for (const c of calls) {
    const t = (byTask[c.task] ??= { calls: 0, input: 0, output: 0, maxCall: 0, reasoning: c.reasoning });
    t.calls += 1;
    t.input += c.input;
    t.output += c.output;
    t.maxCall = Math.max(t.maxCall, c.input + c.output);
  }
  const total = Object.values(byTask).reduce((s, t) => ({ calls: s.calls + t.calls, input: s.input + t.input, output: s.output + t.output }), { calls: 0, input: 0, output: 0 });
  return { byTask, total };
}

function print(rep, base) {
  const pad = (s, n) => String(s).padEnd(n);
  const num = (n) => String(n).padStart(7);
  const diff = (now, was) => (was ? `${num(now)} (${now <= was ? '-' : '+'}${Math.abs(Math.round((1 - now / was) * 100))}%)` : num(now));
  console.log(`\n${pad('task', 17)}${pad('calls', 7)}${pad('input tok', 18)}${pad('output budget', 18)}largest call   reasoning`);
  for (const [k, t] of Object.entries(rep.byTask)) {
    const b = base?.byTask?.[k];
    console.log(`${pad(k, 17)}${pad(t.calls, 7)}${pad(diff(t.input, b?.input), 18)}${pad(diff(t.output, b?.output), 18)}${pad(t.maxCall, 15)}${t.reasoning}`);
  }
  const g = config.llm.providers.groq?.limits?.tpm;
  const t = rep.total;
  const bt = base?.total;
  console.log(`${pad('TOTAL', 17)}${pad(t.calls, 7)}${pad(diff(t.input, bt?.input), 18)}${pad(diff(t.output, bt?.output), 18)}`);
  console.log(`\nWorst case per analysis + blueprint + 4 chat turns: ${t.input + t.output} tokens${bt ? ` (baseline ${bt.input + bt.output})` : ''}.`);
  if (g) {
    const over = Object.entries(rep.byTask).filter(([, x]) => x.maxCall > g * 0.8).map(([k]) => k);
    console.log(`Groq free tier allows ${g} tokens/minute. Tasks whose single call uses >80% of that: ${over.join(', ') || 'none'}.`);
  }
  console.log('Estimates use characters/4, like the router. Output = budget (maximum billable), not actual length.');
}

async function live() {
  const { DatabaseSync } = await import('node:sqlite');
  if (!fs.existsSync(config.databasePath)) {
    console.log(`No database at ${config.databasePath}. Run an analysis with npm run dev first.`);
    return;
  }
  const db = new DatabaseSync(config.databasePath, { readOnly: true });
  const rows = db.prepare(`SELECT task, COUNT(*) AS calls, SUM(cached) AS cached, SUM(CASE WHEN ok=0 THEN 1 ELSE 0 END) AS errors,
      COALESCE(SUM(CASE WHEN cached=0 THEN prompt_tokens END),0) AS prompt, COALESCE(SUM(CASE WHEN cached=0 THEN completion_tokens END),0) AS completion,
      COALESCE(SUM(json_extract(detail,'$.reasoningTokens')),0) AS reasoning, COALESCE(SUM(json_extract(detail,'$.cachedPromptTokens')),0) AS providerCached
    FROM usage_log WHERE kind='llm' AND ts >= ? GROUP BY task ORDER BY prompt DESC`).all(Date.now() - 24 * 3600 * 1000);
  console.log('\nLLM usage in the last 24 h (real provider numbers where reported):');
  console.table(rows);
}

await offline();
const rep = summarize();
const basePath = path.join(ROOT, 'docs', 'token-baseline.json');
const base = !args.has('--save-baseline') && fs.existsSync(basePath) ? JSON.parse(fs.readFileSync(basePath, 'utf8')) : null;
print(rep, base);
if (args.has('--save-baseline')) {
  fs.writeFileSync(basePath, JSON.stringify({ measuredOn: new Date().toISOString().slice(0, 10), note: 'Before token optimisation. Offline estimate, demo data.', ...rep }, null, 2));
  console.log(`\nSaved baseline to ${path.relative(ROOT, basePath)}`);
} else {
  fs.writeFileSync(path.join(ROOT, 'docs', 'token-report.json'), JSON.stringify({ measuredOn: new Date().toISOString().slice(0, 10), ...rep }, null, 2));
}

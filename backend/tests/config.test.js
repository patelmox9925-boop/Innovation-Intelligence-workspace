import test from 'node:test';
import assert from 'node:assert/strict';
import { buildConfig, loadRouting } from '../src/config.js';
import { createLogger, redact, registerSecrets } from '../src/logger.js';
import { makeEnv, TEST_GITHUB_TOKEN } from './helpers.js';

const routing = loadRouting({});

test('an ambient GITHUB_TOKEN / GH_TOKEN (set by gh, git or CI) is never used: only WORKSPACE_GITHUB_TOKEN counts', () => {
  const cfg = buildConfig({ GITHUB_TOKEN: 'ghp_AMBIENTTOKENSHOULDNOTBEUSED123456', GH_TOKEN: 'ghp_ANOTHERAMBIENTTOKEN1234567890', DATABASE_PATH: ':memory:' }, routing);
  assert.equal(cfg.github.token, '');
  const own = buildConfig({ WORKSPACE_GITHUB_TOKEN: TEST_GITHUB_TOKEN, GITHUB_TOKEN: 'ghp_AMBIENTTOKENSHOULDNOTBEUSED123456', DATABASE_PATH: ':memory:' }, routing);
  assert.equal(own.github.token, TEST_GITHUB_TOKEN);
});

test('placeholder values from .env.example count as "not configured"', () => {
  const cfg = buildConfig({ WORKSPACE_GITHUB_TOKEN: 'your_github_token_here', GROQ_API_KEY: 'your_groq_key_here', GEMINI_API_KEY: '', DATABASE_PATH: ':memory:' }, routing);
  assert.equal(cfg.github.token, '');
  assert.equal(cfg.llm.providers.groq.apiKey, '');
  assert.equal(cfg.llm.providers.gemini.apiKey, '');
});

test('DeepSeek is disabled by default even with a key; paid fallback is off by default', () => {
  const cfg = buildConfig(makeEnv({ DEEPSEEK_ENABLED: undefined, ALLOW_PAID_FALLBACK: undefined }), routing);
  assert.equal(cfg.llm.providers.deepseek.enabled, false);
  assert.equal(cfg.llm.providers.deepseek.paid, true);
  assert.equal(cfg.llm.allowPaidFallback, false);
  assert.equal(buildConfig(makeEnv({ DEEPSEEK_ENABLED: 'true' }), routing).llm.providers.deepseek.enabled, true);
});

test('models and local throttles can be overridden from the environment without code changes', () => {
  const cfg = buildConfig(makeEnv({ GROQ_MODEL_FAST: 'my/model', GEMINI_RPM: '7', GEMINI_TPM: '', GITHUB_SEARCH_TTL_HOURS: '2' }), routing);
  assert.equal(cfg.llm.providers.groq.models.fast, 'my/model');
  assert.equal(cfg.llm.providers.gemini.limits.rpm, 7);
  assert.equal(cfg.llm.providers.gemini.limits.tpm, null);
  assert.equal(cfg.github.searchTtlMs, 2 * 3600 * 1000);
});

test('the routing config references only known providers and tiers, and every task has a usable route', () => {
  for (const [name, task] of Object.entries(routing.tasks)) {
    assert.ok(task.route.length > 0, name);
    for (const r of task.route) {
      assert.ok(routing.providers[r.provider], `${name}: unknown provider ${r.provider}`);
      assert.ok(routing.providers[r.provider].models[r.tier], `${name}: ${r.provider} has no ${r.tier} model`);
    }
    assert.ok(task.maxInputTokens > 0 && task.maxOutputTokens > 0, name);
  }
  for (const needed of ['query_planning', 'repo_comparison', 'final_report', 'chat', 'validation']) assert.ok(routing.tasks[needed], `missing task ${needed}`);
});

test('redaction scrubs registered secrets and common key shapes from log lines', () => {
  buildConfig(makeEnv(), routing); // registers the test secrets
  assert.ok(!redact(`token ${TEST_GITHUB_TOKEN} leaked`).includes(TEST_GITHUB_TOKEN));
  assert.ok(!redact('Authorization: Bearer abcdefghijklmnop1234567890').includes('abcdefghijklmnop'));
  assert.ok(!redact('key=AIzaSyA1234567890abcdefghijklmnopqrstuv').includes('AIzaSyA'));

  const lines = [];
  registerSecrets(['super-secret-value-123']);
  const log = createLogger({ level: 'info', sink: { log: (l) => lines.push(l), warn: (l) => lines.push(l), error: (l) => lines.push(l) } });
  log.info('test', { detail: 'contains super-secret-value-123 here' });
  assert.ok(!lines[0].includes('super-secret-value-123'));
  assert.ok(lines[0].includes('[REDACTED]'));
});

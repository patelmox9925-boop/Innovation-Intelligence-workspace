import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { registerSecrets } from './logger.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const BACKEND_ROOT = path.resolve(here, '..');
export const PROJECT_ROOT = path.resolve(BACKEND_ROOT, '..');

/** Load .env files into process.env without overriding real environment variables. Tolerates a Windows BOM. */
export function loadEnvFiles(files = [path.join(PROJECT_ROOT, '.env'), path.join(BACKEND_ROOT, '.env')]) {
  for (const file of files) {
    if (!existsSync(file)) continue;
    const parsed = parseEnv(readFileSync(file, 'utf8').replace(/^﻿/, ''));
    for (const [k, v] of Object.entries(parsed)) if (process.env[k] === undefined) process.env[k] = v;
  }
}

const PLACEHOLDER = /^(your_.*_here|changeme|xxx+|)$/i;

function secret(env, name) {
  const v = (env[name] ?? '').trim();
  return PLACEHOLDER.test(v) ? '' : v;
}
function int(env, name, fallback) {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}
function bool(env, name, fallback = false) {
  const raw = (env[name] ?? '').trim().toLowerCase();
  if (!raw) return fallback;
  return ['1', 'true', 'yes', 'on'].includes(raw);
}

/**
 * Build the runtime config from an env object and the routing JSON.
 * Pure function: tests pass their own `env` and `routing`.
 */
export function buildConfig(env = process.env, routing = loadRouting(env)) {
  const hours = (h) => h * 3600 * 1000;

  const providers = {};
  for (const [id, p] of Object.entries(routing.providers)) {
    const prefix = id.toUpperCase();
    const apiKey = secret(env, p.apiKeyEnv);
    const explicitlyEnabled = p.enabledEnv ? bool(env, p.enabledEnv, false) : true;
    providers[id] = {
      id,
      label: p.label,
      baseUrl: p.baseUrl,
      apiKey,
      paid: Boolean(p.paid),
      enabled: explicitlyEnabled,
      tokenParam: p.tokenParam ?? 'max_tokens',
      supportsJsonMode: p.supportsJsonMode !== false,
      models: {
        fast: env[`${prefix}_MODEL_FAST`] || p.models.fast,
        strong: env[`${prefix}_MODEL_STRONG`] || p.models.strong,
      },
      limits: {
        rpm: int(env, `${prefix}_RPM`, p.limits?.rpm ?? null),
        tpm: int(env, `${prefix}_TPM`, p.limits?.tpm ?? null),
        rpd: int(env, `${prefix}_RPD`, p.limits?.rpd ?? null),
      },
      reasoning: p.reasoning ?? null,
      docs: p.docs,
    };
  }

  const tasks = {};
  for (const [name, t] of Object.entries(routing.tasks)) {
    tasks[name] = {
      name,
      description: t.description,
      route: t.route,
      maxInputTokens: t.maxInputTokens,
      maxOutputTokens: t.maxOutputTokens,
      temperature: t.temperature ?? 0.2,
      json: Boolean(t.json),
      cacheTtlMs: hours(t.cacheTtlHours ?? 0),
      dailyRequestBudget: t.dailyRequestBudget ?? null,
      reasoningEffort: env[`TASK_${name.toUpperCase()}_REASONING`] || t.reasoningEffort || null,
    };
  }

  const config = {
    port: int(env, 'PORT', 3001),
    host: env.HOST || '127.0.0.1',
    corsOrigins: (env.CORS_ORIGINS || 'http://localhost:5173,http://127.0.0.1:5173').split(',').map((s) => s.trim()).filter(Boolean),
    databasePath: path.resolve(BACKEND_ROOT, env.DATABASE_PATH || './data/app.db'),
    logLevel: env.LOG_LEVEL || 'info',
    aiServiceUrl: (env.AI_SERVICE_URL || 'http://127.0.0.1:8000').replace(/\/+$/, ''),
    github: {
      token: secret(env, 'WORKSPACE_GITHUB_TOKEN'),
      searchTtlMs: hours(int(env, 'GITHUB_SEARCH_TTL_HOURS', 24)),
      readmeTtlMs: hours(int(env, 'GITHUB_README_TTL_HOURS', 168)),
      timeoutMs: int(env, 'GITHUB_REQUEST_TIMEOUT_MS', 15000),
      maxReadmeChars: int(env, 'GITHUB_MAX_README_CHARS', 8000),
      minRemaining: int(env, 'GITHUB_MIN_REMAINING', 25),
    },
    llm: {
      timeoutMs: int(env, 'LLM_REQUEST_TIMEOUT_MS', 45000),
      allowPaidFallback: bool(env, 'ALLOW_PAID_FALLBACK', false),
      providers,
      tasks,
      routing: { version: routing.version, verifiedOn: routing.verifiedOn, notes: routing.notes ?? [] },
    },
  };

  // Everything secret goes into the redaction list so it can never reach a log line or error message.
  registerSecrets([config.github.token, ...Object.values(providers).map((p) => p.apiKey)]);
  return config;
}

export function loadRouting(env = process.env) {
  const file = env.LLM_ROUTING_CONFIG
    ? path.resolve(PROJECT_ROOT, env.LLM_ROUTING_CONFIG)
    : path.join(BACKEND_ROOT, 'config', 'routing.json');
  return JSON.parse(readFileSync(file, 'utf8'));
}

import express from 'express';
import cors from 'cors';
import { z } from 'zod';
import { AppError, GitHubError, ValidationError } from './errors.js';
import { errorHandler, notFound, rateLimit, requestContext } from './middleware.js';
import { ProjectInputSchema, ProjectStore } from './projects.js';
import { discoverRepositories, fetchRepositoryByUrl } from './github/discovery.js';
import { planQueries } from './github/planner.js';
import { parseGitHubRepoUrl } from './github/repoUrl.js';
import { AnalysisStore } from './analysis/store.js';
import { runAnalysis, DEFAULT_OPTIONS } from './analysis/pipeline.js';
import { buildBlueprint, exportMarkdown } from './analysis/blueprint.js';
import { chatTurn } from './analysis/chat.js';
import { AiClient } from './ai/client.js';

const APP_VERSION = '0.1.0';

const AnalysisRequestSchema = z.object({
  projectId: z.string().uuid().optional(),
  project: ProjectInputSchema,
  options: z
    .object({
      maxRepos: z.number().int().min(3).max(15).default(DEFAULT_OPTIONS.maxRepos),
      compareTop: z.number().int().min(1).max(8).default(DEFAULT_OPTIONS.compareTop),
      compareExtraIfHigh: z.number().int().min(0).max(3).default(DEFAULT_OPTIONS.compareExtraIfHigh),
      validateTop: z.number().int().min(0).max(3).default(DEFAULT_OPTIONS.validateTop),
      useLlm: z.boolean().default(DEFAULT_OPTIONS.useLlm),
    })
    .default({ ...DEFAULT_OPTIONS }),
});

const SearchRequestSchema = z.object({
  projectId: z.string().uuid().optional(),
  project: ProjectInputSchema,
  options: z
    .object({
      maxRepos: z.number().int().min(1).max(15).default(10),
      useLlm: z.boolean().default(true),
      fetchReadmes: z.boolean().default(true),
    })
    .default({ maxRepos: 10, useLlm: true, fetchReadmes: true }),
});

/**
 * Build the Express app. Everything it needs is injected, so tests can run it
 * against fake GitHub/LLM transports without touching the network.
 */
export function createApp({ config, db, cache, usage, github, router, logger, fetchImpl = globalThis.fetch, ai, dataLabel = 'live-github', runner = runAnalysis }) {
  const app = express();
  const projects = new ProjectStore(db);
  const analyses = new AnalysisStore(db);
  analyses.markInterrupted();
  const aiClient = ai ?? new AiClient({ baseUrl: config.aiServiceUrl, fetchImpl });
  const running = new Set();

  app.disable('x-powered-by');
  app.set('trust proxy', false);
  app.use(requestContext(logger));
  app.use(
    cors({
      origin(origin, cb) {
        // No Origin header = curl / same-origin / server-to-server. Browsers must come from the allow-list.
        if (!origin || config.corsOrigins.includes(origin)) return cb(null, true);
        return cb(null, false);
      },
    }),
  );
  app.use(express.json({ limit: '256kb' }));

  const spendLimiter = rateLimit({ windowMs: 60_000, max: 12 });

  // ---------------------------------------------------------------- health
  app.get('/api/health', async (_req, res) => {
    const ai = await checkAiService(config.aiServiceUrl, fetchImpl);
    const llm = router.describe().providers;
    res.json({
      status: 'ok',
      mode: dataLabel === 'demo' ? 'demo' : 'live',
      version: APP_VERSION,
      time: new Date().toISOString(),
      services: {
        backend: { ok: true },
        aiService: ai,
        github: githubHealth(github.status()),
        llm: {
          ok: llm.some((p) => p.configured && p.enabled),
          providers: llm.map((p) => ({ id: p.id, configured: p.configured, enabled: p.enabled, status: p.health.status, breaker: p.breaker.state })),
        },
      },
    });
  });

  // ---------------------------------------------------------------- settings (never returns a secret)
  app.get('/api/settings', async (_req, res) => {
    const ai = await checkAiService(config.aiServiceUrl, fetchImpl);
    res.json({
      app: { version: APP_VERSION, node: process.version, mode: dataLabel === 'demo' ? 'demo' : 'live' },
      llm: router.describe(),
      github: { ...github.status(), cache: cache.stats() },
      aiService: ai,
      usage: usage.last24h(),
      recentRequests: usage.recent(15),
    });
  });

  app.post('/api/settings/test-provider', rateLimit({ windowMs: 60_000, max: 6 }), async (req, res) => {
    const { provider, tier } = z.object({ provider: z.string().max(30), tier: z.enum(['fast', 'strong']).default('fast') }).parse(req.body);
    res.json(await router.ping(provider, tier));
  });

  app.post('/api/settings/github/refresh', rateLimit({ windowMs: 60_000, max: 4 }), async (_req, res) => {
    try {
      res.json({ ok: true, note: 'Used one GitHub API call to read your current rate limits.', status: await github.probe() });
    } catch (e) {
      if (e instanceof GitHubError) return res.status(e.kind === 'auth' ? 401 : 502).json({ ok: false, error: { code: `github_${e.kind}`, message: e.message } });
      throw e;
    }
  });

  // ---------------------------------------------------------------- projects
  app.get('/api/projects/:id', (req, res) => {
    const p = projects.get(req.params.id);
    if (!p) throw new AppError('not_found', 'Project not found.', { status: 404 });
    res.json(p);
  });

  // ---------------------------------------------------------------- GitHub discovery
  app.post('/api/discovery/search', spendLimiter, async (req, res) => {
    const body = SearchRequestSchema.parse(req.body);
    const { project, options } = body;

    // 1. Validate the optional repo URL BEFORE spending anything.
    const repoRef = project.repoUrl ? parseGitHubRepoUrl(project.repoUrl) : null;

    // 2. Persist the input first so a later failure never loses it.
    const projectId = projects.save(project, body.projectId);
    const warnings = [];

    // 3. Optional: the user's own repository (metadata + README only; nothing is cloned or run).
    let ownRepo = null;
    if (repoRef) {
      try {
        ownRepo = (await fetchRepositoryByUrl({ client: github, config, url: repoRef.canonicalUrl })).repo;
      } catch (e) {
        if (e instanceof GitHubError) warnings.push({ code: `repo_${e.kind}`, message: `Could not read ${repoRef.fullName}: ${e.message}` });
        else throw e;
      }
    }

    // 4. Query plan (rule-based, optionally enriched by a model; planning failures never block).
    const { plan, llm } = await planQueries({ project, router, useLlm: options.useLlm });

    // 5. Search + rank + READMEs, cache-first.
    const result = await discoverRepositories({
      client: github,
      config,
      project,
      plan,
      maxRepos: options.maxRepos,
      fetchReadmes: options.fetchReadmes,
      excludeFullName: repoRef?.fullName ?? null,
    });

    const payload = {
      projectId,
      dataLabel: 'live-github', // each candidate also records whether it came from live, cache or stale cache
      planner: { queries: plan.map(({ q, purpose, source }) => ({ q, purpose, source })), llm },
      ownRepo,
      warnings,
      ...result,
      github: github.status(),
    };

    if (result.candidates.length === 0 && result.stoppedBecause) {
      const s = result.stoppedBecause;
      return res.status(503).json({
        error: { code: `github_${s.kind}`, message: s.message, retryable: true, resetAt: s.resetAt ? new Date(s.resetAt).toISOString() : null },
        projectId,
        planner: payload.planner,
        queries: result.queries,
        coverage: result.coverage,
        github: payload.github,
      });
    }
    res.json(payload);
  });

  app.post('/api/discovery/repo', spendLimiter, async (req, res) => {
    const { url } = z.object({ url: z.string().max(300) }).parse(req.body);
    try {
      const { repo } = await fetchRepositoryByUrl({ client: github, config, url });
      res.json({ repo });
    } catch (e) {
      if (e instanceof ValidationError) throw e;
      if (e instanceof GitHubError) {
        const status = { not_found: 404, auth: 401, rate_limit: 429 }[e.kind] ?? 502;
        throw new AppError(`github_${e.kind}`, e.message, { status, retryable: ['rate_limit', 'network', 'timeout', 'server'].includes(e.kind) });
      }
      throw e;
    }
  });

  // ---------------------------------------------------------------- analyses (the main workflow)
  app.post('/api/analyses', rateLimit({ windowMs: 60_000, max: 6 }), (req, res) => {
    const body = AnalysisRequestSchema.parse(req.body);
    if (running.size >= 2) throw new AppError('busy', 'Two analyses are already running. Wait for one to finish; GitHub requests are rate limited.', { status: 429, retryable: true });
    const projectId = projects.save(body.project, body.projectId); // saved before anything external happens
    const id = analyses.create(projectId, body.options);
    running.add(id);
    runner({ id, project: body.project, options: body.options, deps: { store: analyses, github, config, router, ai: aiClient, logger, dataLabel } })
      .catch((e) => logger.error({ err: e?.message }, 'analysis runner crashed'))
      .finally(() => running.delete(id));
    res.status(202).json({ analysisId: id, projectId });
  });

  const loadAnalysis = (id) => {
    const a = analyses.get(id);
    if (!a) throw new AppError('not_found', 'Analysis not found.', { status: 404 });
    return a;
  };

  app.get('/api/analyses/:id', (req, res) => {
    const a = loadAnalysis(req.params.id);
    res.json({ ...a, project: projects.get(a.projectId)?.input ?? null });
  });

  app.get('/api/projects/:id/analyses', (req, res) => res.json({ analyses: analyses.forProject(req.params.id) }));

  app.post('/api/analyses/:id/blueprint', spendLimiter, async (req, res) => {
    const a = loadAnalysis(req.params.id);
    if (a.status !== 'completed' || !a.result?.gapMap) throw new AppError('not_ready', 'The analysis has not finished yet.', { status: 409 });
    const { gapIds } = z.object({ gapIds: z.array(z.string().max(20)).max(20).optional() }).parse(req.body ?? {});
    const all = a.result.gapMap.gaps;
    const chosen = gapIds?.length ? all.filter((g) => gapIds.includes(g.id)) : [...all].sort((x, y) => (y.priority ?? -1) - (x.priority ?? -1)).slice(0, 4);
    const project = projects.get(a.projectId).input;
    const blueprint = await buildBlueprint({ project, gaps: chosen, assessment: a.result.assessment, router });
    blueprint.basedOnGaps = chosen.map((g) => g.id);
    analyses.patch(a.id, { blueprint });
    res.json({ blueprint });
  });

  app.get('/api/analyses/:id/chat', (req, res) => {
    loadAnalysis(req.params.id);
    res.json({ messages: analyses.chat(req.params.id) });
  });

  const prepareChat = (req) => {
    const a = loadAnalysis(req.params.id);
    const { message } = z.object({ message: z.string().trim().min(2, 'Write a question or instruction.').max(2000) }).parse(req.body ?? {});
    if (!a.result?.candidates?.length) throw new AppError('not_ready', 'There is no analysis to discuss yet.', { status: 409 });
    return { a, message, project: projects.get(a.projectId).input, history: analyses.chat(a.id) };
  };
  const chatFailure = (e) => (e instanceof AppError ? e : new AppError(e?.code ?? `llm_${e?.kind ?? 'error'}`, e?.message ?? 'The language model could not answer.', { status: 503, retryable: true }));
  const saveChat = (a, message, reply) => {
    if (!reply.content) throw new AppError('empty_reply', 'The model returned an empty answer. Try rephrasing.', { status: 502, retryable: true });
    // Nothing is stored on failure, so the user can resend the same message.
    analyses.addChat(a.id, 'user', message);
    analyses.addChat(a.id, 'assistant', reply.content, { provider: reply.provider, model: reply.model, fallbackUsed: reply.fallbackUsed, paid: reply.paid });
    return analyses.chat(a.id);
  };

  app.post('/api/analyses/:id/chat', spendLimiter, async (req, res) => {
    const { a, message, project, history } = prepareChat(req);
    let reply;
    try {
      reply = await chatTurn({ router, project, analysis: a, history, message });
    } catch (e) {
      throw chatFailure(e);
    }
    res.json({ messages: saveChat(a, message, reply) });
  });

  // Same as above, streamed as server-sent events: `delta` {text}, `reset` (a fallback provider starts over),
  // `done` {messages}, `error` {error}. Validation errors still come back as normal JSON before the stream opens.
  app.post('/api/analyses/:id/chat/stream', spendLimiter, async (req, res) => {
    const { a, message, project, history } = prepareChat(req);
    res.status(200).set({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.flushHeaders?.();
    const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    const ctrl = new AbortController();
    res.on('close', () => { if (!res.writableEnded) ctrl.abort(); });
    try {
      const reply = await chatTurn({ router, project, analysis: a, history, message, signal: ctrl.signal, onDelta: (text) => send('delta', { text }), onReset: () => send('reset', {}) });
      send('done', { messages: saveChat(a, message, reply) });
    } catch (e) {
      if (ctrl.signal.aborted) return; // the browser went away; nothing to tell it
      const err = chatFailure(e);
      send('error', { error: { code: err.code, message: err.message, retryable: err.retryable ?? true } });
    }
    res.end();
  });

  // Revised concept: save the edited idea as a new project version and re-run. GitHub searches and model answers that are
  // unchanged come from cache, so only the parts the edit affects cost quota.
  app.post('/api/analyses/:id/revise', rateLimit({ windowMs: 60_000, max: 6 }), (req, res) => {
    const a = loadAnalysis(req.params.id);
    const body = z.object({ project: ProjectInputSchema, options: AnalysisRequestSchema.shape.options.optional() }).parse(req.body);
    if (running.size >= 2) throw new AppError('busy', 'Two analyses are already running. Wait for one to finish.', { status: 429, retryable: true });
    const options = body.options ?? a.options ?? { ...DEFAULT_OPTIONS };
    const projectId = projects.save(body.project); // a new project record: the original stays untouched
    const id = analyses.create(projectId, options);
    analyses.patch(id, { revisionOf: a.id });
    running.add(id);
    runner({ id, project: body.project, options, deps: { store: analyses, github, config, router, ai: aiClient, logger, dataLabel } })
      .catch((e) => logger.error({ err: e?.message }, 'analysis runner crashed'))
      .finally(() => running.delete(id));
    res.status(202).json({ analysisId: id, projectId, revisionOf: a.id });
  });

  app.get('/api/analyses/:id/export', (req, res) => {
    const a = loadAnalysis(req.params.id);
    const project = projects.get(a.projectId).input;
    const format = req.query.format === 'json' ? 'json' : 'md';
    const base = (project.name || 'analysis').replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 40) || 'analysis';
    res.setHeader('Content-Disposition', `attachment; filename="${base}.${format}"`);
    if (format === 'json') return res.json({ project, ...a });
    res.type('text/markdown').send(exportMarkdown({ project, analysis: a }));
  });

  app.use(notFound);
  app.use(errorHandler(logger));
  return app;
}

/**
 * GitHub health is derived from traffic we have already seen, so checking health never spends a request.
 * 'unverified' means no GitHub call has been made yet in this run (use Settings > Refresh to verify).
 */
function githubHealth(s) {
  let state = 'unverified';
  if (s.blockedUntil) state = 'rate_limited';
  else if (s.lastError?.kind === 'auth') state = 'auth_failed';
  else if (s.lastError) state = 'degraded';
  else if (s.requests.network > 0) state = 'ok';
  return { ok: ['ok', 'unverified'].includes(state), state, tokenConfigured: s.tokenConfigured, lastError: s.lastError, blockedUntil: s.blockedUntil, resources: s.resources };
}

async function checkAiService(baseUrl, fetchImpl) {
  const started = Date.now();
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 1500);
    const res = await fetchImpl(`${baseUrl}/health`, { signal: ctrl.signal }).finally(() => clearTimeout(timer));
    if (!res.ok) return { ok: false, url: baseUrl, detail: `HTTP ${res.status}`, latencyMs: Date.now() - started };
    const body = await res.json().catch(() => ({}));
    return { ok: true, url: baseUrl, latencyMs: Date.now() - started, detail: body };
  } catch {
    return { ok: false, url: baseUrl, detail: 'Not reachable. Start it with `npm run dev:ai` (or `npm run dev`).', latencyMs: Date.now() - started };
  }
}

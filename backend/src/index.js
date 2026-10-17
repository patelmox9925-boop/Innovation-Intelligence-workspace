import { buildConfig, loadEnvFiles } from './config.js';
import { createLogger } from './logger.js';
import { openDatabase } from './db.js';
import { Cache } from './cache.js';
import { UsageTracker } from './usage.js';
import { GitHubClient } from './github/client.js';
import { createAdapters } from './llm/adapters.js';
import { LlmRouter } from './llm/router.js';
import { createApp } from './app.js';
import { createDemoRouter, fakeGithubFetch } from './demo.js';

loadEnvFiles();
const config = buildConfig();
const logger = createLogger({ level: config.logLevel });

const demo = /^(1|true|yes)$/i.test(process.env.DEMO_MODE ?? '');
// Demo mode uses a throwaway in-memory database so fictional data can never mix with real cached results.
const db = openDatabase(demo ? ':memory:' : config.databasePath);
const cache = new Cache(db);
const usage = new UsageTracker(db);
const github = demo ? new GitHubClient({ config, cache, usage, fetchImpl: fakeGithubFetch(), sleep: async () => {} }) : new GitHubClient({ config, cache, usage });
const realRouter = new LlmRouter({ config, adapters: createAdapters(config), usage, cache, logger });
const router = demo ? createDemoRouter(realRouter) : realRouter;

const app = createApp({ config, db, cache, usage, github, router, logger, dataLabel: demo ? 'demo' : 'live-github' });
if (demo) logger.warn('DEMO MODE: GitHub and the language models are simulated with fictional data. Nothing here describes real repositories.');

// Startup summary: booleans only. Secrets are never printed.
const providers = router.describe().providers.map((p) => ({ id: p.id, configured: p.configured, enabled: p.enabled, paid: p.paid }));
logger.info('startup', { port: config.port, githubToken: github.authenticated, providers });
if (!github.authenticated) logger.warn('WORKSPACE_GITHUB_TOKEN not set: limited to 60 requests/hour and 10 searches/minute.');
if (!providers.some((p) => p.configured && p.enabled)) logger.warn('No LLM provider key configured. Discovery still works with rule-based queries; AI analysis needs a key in .env.');

const server = app.listen(config.port, config.host, () => {
  logger.info('listening', { url: `http://${config.host}:${config.port}` });
});
server.on('error', (e) => {
  logger.error('server_error', { code: e.code, message: e.message });
  process.exit(1);
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    server.close(() => {
      db.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 2000).unref();
  });
}

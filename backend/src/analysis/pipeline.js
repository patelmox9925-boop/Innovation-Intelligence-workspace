import { discoverRepositories, fetchRepositoryByUrl } from '../github/discovery.js';
import { planQueries } from '../github/planner.js';
import { parseGitHubRepoUrl } from '../github/repoUrl.js';
import { GitHubError } from '../errors.js';
import { buildEvidence } from './evidence.js';
import { compareWithLlm, retrievalOnlyComparison, validateWithLlm } from './compare.js';
import { assessCoverage, assessDifferentiation, buildMatrix } from './assess.js';
import { buildGapMap } from './gaps.js';

const slimRepo = (c) => ({
  id: c.id, fullName: c.fullName, url: c.url, description: c.description, language: c.language, topics: c.topics,
  stars: c.stars, forks: c.forks, license: c.license, archived: c.archived, isFork: c.isFork,
  pushedAt: c.pushedAt, updatedAt: c.updatedAt, matchedQueries: c.matchedQueries,
  readme: { status: c.readme?.status ?? 'none', retrieval: c.readme?.retrieval ?? null, truncated: Boolean(c.readme?.truncated) },
});

/** Default analysis options. Used by the API and by scripts/token-report.mjs. */
// compareTop 3 (+ up to 2 more when ranking puts them in the "high" band): the 4th and 5th repo rarely change the verdict.
export const DEFAULT_OPTIONS = Object.freeze({ maxRepos: 10, compareTop: 3, compareExtraIfHigh: 2, validateTop: 1, useLlm: true });

/** Which ranked entries get a model comparison. Pure, so it is easy to test. */
export function selectForComparison(entries, { compareTop, compareExtraIfHigh = 0 }) {
  const extra = entries.slice(compareTop, compareTop + compareExtraIfHigh).filter((e) => e._rank?.band === 'high');
  return [...entries.slice(0, compareTop), ...extra];
}

/** The blind second opinion only runs when the first answer claims real similarity, the case where a wrong call matters. */
export const needsSecondOpinion = (comparison) => ['moderate', 'high'].includes(comparison?.dimensions?.overall?.level);

const ideaForRanking =(p) => ({ name: p.name, description: p.description, problem: p.problem, targetUsers: p.targetUsers, features: p.features ?? [], techStack: p.techStack ?? [] });

/**
 * Run the whole analysis. Every stage persists its output, so the UI can poll and a failure keeps finished work.
 * Never throws: failures are recorded on the analysis.
 */
/** Wrap the router so every model call made for one analysis is tallied on the analysis itself. */
export function tallyingRouter(router, tally) {
  return {
    ...router,
    describe: (...a) => router.describe?.(...a),
    async run(req) {
      const r = await router.run(req);
      const t = (tally.byTask[req.task] ??= { calls: 0, cached: 0, promptTokens: 0, completionTokens: 0 });
      t.calls += 1;
      tally.calls += 1;
      if (r.cached) {
        t.cached += 1;
        tally.cached += 1;
      } else if (r.usage) {
        t.promptTokens += r.usage.promptTokens ?? 0;
        t.completionTokens += r.usage.completionTokens ?? 0;
        tally.promptTokens += r.usage.promptTokens ?? 0;
        tally.completionTokens += r.usage.completionTokens ?? 0;
        tally.reasoningTokens += r.usage.reasoningTokens ?? 0;
      }
      return r;
    },
  };
}

export const emptyTally = () => ({ calls: 0, cached: 0, promptTokens: 0, completionTokens: 0, reasoningTokens: 0, byTask: {} });

export async function runAnalysis({ id, project, options, deps }) {
  const { store, github, config, ai, logger } = deps;
  const result = { dataLabel: deps.dataLabel ?? 'live-github', warnings: [], tokenUsage: emptyTally() };
  const router = tallyingRouter(deps.router, result.tokenUsage);
  const stage = (s, u) => store.setStage(id, s, u);
  const now = () => new Date().toISOString();
  const save = (extra = {}) => store.patch(id, { result: { ...result, ...extra } });

  try {
    // ------------------------------------------------------------ discovery
    stage('discovery', { status: 'running', startedAt: now() });
    const repoRef = project.repoUrl ? parseGitHubRepoUrl(project.repoUrl) : null;
    if (repoRef) {
      try {
        result.ownRepo = (await fetchRepositoryByUrl({ client: github, config, url: repoRef.canonicalUrl })).repo;
        delete result.ownRepo.readme;
      } catch (e) {
        if (!(e instanceof GitHubError)) throw e;
        result.warnings.push({ code: `repo_${e.kind}`, message: `Could not read ${repoRef.fullName}: ${e.message}` });
      }
    }
    const { plan, llm } = await planQueries({ project, router, useLlm: options.useLlm });
    result.planner = { queries: plan.map(({ q, purpose, source }) => ({ q, purpose, source })), llm };
    const disc = await discoverRepositories({ client: github, config, project, plan, maxRepos: options.maxRepos, fetchReadmes: true, excludeFullName: repoRef?.fullName ?? null });
    result.queries = disc.queries;
    result.coverage = disc.coverage;
    if (disc.candidates.length === 0 && disc.stoppedBecause) {
      const s = disc.stoppedBecause;
      stage('discovery', { status: 'failed', finishedAt: now(), detail: s.message });
      save();
      store.patch(id, { error: { code: `github_${s.kind}`, message: s.message, retryable: true, resetAt: s.resetAt ? new Date(s.resetAt).toISOString() : null } }, 'failed');
      return;
    }
    stage('discovery', { status: 'done', finishedAt: now(), detail: `${disc.coverage.queriesExecuted} of ${disc.coverage.queriesPlanned} queries ran (${disc.coverage.queriesFromCache} from cache); ${disc.coverage.candidatesFound} repositories, ${disc.coverage.candidatesWithReadme} with a README.` });
    result.candidates = disc.candidates.map((c, i) => ({ repo: slimRepo(c), rank: i + 1, retrieval: { band: null, score: c.preliminaryScore, method: 'github-preliminary' } }));
    save();

    if (disc.candidates.length === 0) {
      for (const s of ['ranking', 'comparison', 'gaps']) stage(s, { status: 'skipped', detail: 'No candidate repositories were found.' });
      result.matrix = buildMatrix(project, []);
      result.assessment = { differentiation: assessDifferentiation([]), searchCoverage: assessCoverage({ coverage: disc.coverage, rankingMethod: null, analyzed: [], planned: 0 }) };
      result.assessment.differentiation.reasons.unshift('No repositories matched the searches. That does not prove that no similar solution exists.');
      stage('assessment', { status: 'done', finishedAt: now() });
      save();
      store.patch(id, {}, 'completed');
      return;
    }

    // ------------------------------------------------------------ ranking
    stage('ranking', { status: 'running', startedAt: now() });
    let ranked = null;
    let rankingMethod;
    try {
      ranked = await ai.rank(ideaForRanking(project), disc.candidates.map((c) => ({ id: c.id, fullName: c.fullName, description: c.description, topics: c.topics, language: c.language, readme: c.readme?.status === 'ok' ? c.readme.text : null })));
      rankingMethod = { ...ranked.method, embedding: ranked.embedding };
      stage('ranking', { status: 'done', finishedAt: now(), detail: `${ranked.method.backend}${ranked.method.semantic ? '' : ' (lexical fallback, not semantic)'}` });
    } catch (e) {
      rankingMethod = { backend: 'github-preliminary', model: null, semantic: false, calibrated: false, note: 'The AI service was unavailable, so candidates keep GitHub-search ordering with no similarity scores.' };
      result.warnings.push({ code: 'ai_service_unavailable', message: `Ranking service unavailable (${e.message}). Using GitHub ordering. Start it with \`npm run dev:ai\`.` });
      stage('ranking', { status: 'failed', finishedAt: now(), detail: 'AI service unavailable; fell back to GitHub ordering.' });
    }
    result.ranking = rankingMethod;
    const rankMap = new Map((ranked?.results ?? []).map((r) => [String(r.id), r]));
    const ordered = ranked ? [...disc.candidates].sort((a, b) => (rankMap.get(String(a.id))?.rank ?? 99) - (rankMap.get(String(b.id))?.rank ?? 99)) : disc.candidates;
    const entries = ordered.map((c, i) => {
      const r = rankMap.get(String(c.id));
      return {
        repo: slimRepo(c), rank: i + 1,
        retrieval: r ? { score: r.score, band: r.band, components: r.components, method: ranked.method.backend, basis: r.basis } : { score: c.preliminaryScore, band: null, method: 'github-preliminary' },
        _full: c, _rank: r,
      };
    });
    result.candidates = entries.map(({ _full, _rank, ...e }) => e);
    save();

    // ------------------------------------------------------------ comparison
    stage('comparison', { status: 'running', startedAt: now() });
    const toCompare = selectForComparison(entries, { compareTop: options.compareTop, compareExtraIfHigh: options.compareExtraIfHigh ?? 0 });
    const analyzed = [];
    let consecutiveFailures = 0;
    let llmDisabledReason = options.useLlm ? null : 'disabled_by_request';
    for (const [i, e] of toCompare.entries()) {
      const evidence = buildEvidence(e._full, e._rank);
      let comparison;
      if (!llmDisabledReason) {
        try {
          const c = await compareWithLlm({ router, project, repo: e.repo, evidence });
          comparison = { status: 'verified-llm', ...c };
          consecutiveFailures = 0;
        } catch (err) {
          consecutiveFailures += 1;
          comparison = { ...retrievalOnlyComparison(project, e.repo, e._rank, evidence), status: 'retrieval-only', failure: { code: err?.code ?? err?.kind ?? 'error', message: String(err?.message ?? err).slice(0, 300) } };
          if (consecutiveFailures >= 2) llmDisabledReason = 'providers_failed_repeatedly';
        }
      } else {
        comparison = { ...retrievalOnlyComparison(project, e.repo, e._rank, evidence), status: 'retrieval-only', failure: { code: llmDisabledReason, message: llmDisabledReason === 'disabled_by_request' ? 'Language-model comparison was switched off.' : 'Skipped after repeated provider failures.' } };
      }
      // blind second opinion from a different provider for the closest match only
      let validation = null;
      if (i < options.validateTop && comparison.status === 'verified-llm' && options.useLlm && !needsSecondOpinion(comparison)) {
        validation = { skipped: true, reason: 'low_similarity', note: 'Second opinion skipped: the first comparison found low or unknown overall similarity.' };
      } else if (i < options.validateTop && comparison.status === 'verified-llm' && options.useLlm) {
        try {
          validation = await validateWithLlm({ router, project, repo: e.repo, evidence, firstProvider: comparison.provider, first: comparison });
        } catch (err) {
          validation = { skipped: true, reason: err?.code ?? err?.kind ?? 'error' };
        }
      }
      analyzed.push({ repo: e.repo, rank: e.rank, retrieval: e.retrieval, evidence, comparison, validation });
      const done = analyzed.map((a) => a);
      const rest = result.candidates.map((c) => analyzed.find((a) => a.repo.fullName === c.repo.fullName) ?? c);
      result.candidates = rest;
      stage('comparison', { status: 'running', detail: `${done.length} of ${toCompare.length} compared` });
      save();
    }
    const nLlm = analyzed.filter((a) => a.comparison.status === 'verified-llm').length;
    stage('comparison', { status: 'done', finishedAt: now(), detail: `${nLlm} of ${analyzed.length} compared by a language model with verified evidence${nLlm < analyzed.length ? '; the rest are retrieval-only' : ''}.` });

    // ------------------------------------------------------------ assessment
    stage('assessment', { status: 'running', startedAt: now() });
    result.matrix = buildMatrix(project, analyzed);
    result.assessment = {
      differentiation: assessDifferentiation(analyzed),
      searchCoverage: assessCoverage({ coverage: disc.coverage, rankingMethod, analyzed, planned: toCompare.length }),
      disagreements: analyzed.filter((a) => a.validation && !a.validation.skipped && !a.validation.agree).map((a) => ({ repo: a.repo.fullName, ...a.validation })),
    };
    stage('assessment', { status: 'done', finishedAt: now() });
    save();

    // ------------------------------------------------------------ gaps
    stage('gaps', { status: 'running', startedAt: now() });
    result.gapMap = await buildGapMap({ project, matrix: result.matrix, analyzed, router: options.useLlm && !llmDisabledReason ? router : null });
    stage('gaps', { status: 'done', finishedAt: now(), detail: `${result.gapMap.gaps.length} gaps${result.gapMap.enrichment.used ? ' with model-written rationale' : ' (derived from the comparison, no model rationale)'}` });
    save();
    store.patch(id, {}, 'completed');
  } catch (err) {
    logger?.error?.({ err: err?.message, analysisId: id }, 'analysis failed');
    const cur = store.get(id);
    const running = cur?.stages.find((s) => s.status === 'running');
    if (running) stage(running.id, { status: 'failed', finishedAt: now(), detail: String(err?.message ?? err).slice(0, 200) });
    save();
    store.patch(id, { error: { code: err?.code ?? 'analysis_failed', message: String(err?.message ?? err).slice(0, 400), retryable: true } }, 'failed');
  }
}

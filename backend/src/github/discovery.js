import { GitHubError } from '../errors.js';
import { cleanReadme, extractKeywords, sanitizeQueryText, tokenize } from './text.js';
import { parseGitHubRepoUrl } from './repoUrl.js';

const asList = (v) => (Array.isArray(v) ? v : typeof v === 'string' && v.trim() ? v.split(/\n|;|,(?=\s*[A-Z])/) : []).map((s) => String(s).trim()).filter(Boolean);

/** Flatten the user's project fields into one text block (used for keyword overlap scoring). */
export function projectText(project) {
  return [project.name, project.description, project.problem, project.targetUsers, ...asList(project.features), ...asList(project.techStack)]
    .filter(Boolean)
    .join('\n');
}

/**
 * Deterministic query plan derived from the problem, users, features and approach.
 * Always available, even when no LLM is reachable. Each entry also carries a `relaxed`
 * variant (fewer terms) used only when the strict query finds almost nothing.
 */
/** Crude singular/plural key so "disease" and "diseases" are not both spent on one query. */
const stemKey = (w) => w.toLowerCase().replace(/ies$/, 'y').replace(/([^s])s$/, '$1');
function dedupeStems(words) {
  const seen = new Set();
  return words.filter((w) => {
    const k = stemKey(w);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export function buildQueryPlan(project, { maxQueries = 6 } = {}) {
  const plan = [];
  const seen = new Set();
  const add = (rawWords, purpose) => {
    const words = dedupeStems(rawWords);
    const q = sanitizeQueryText(words.join(' '), { maxWords: 6 });
    if (q.split(' ').length < 2 || seen.has(q.toLowerCase())) return;
    seen.add(q.toLowerCase());
    plan.push({ q, purpose, source: 'rule', relaxed: sanitizeQueryText(words.slice(0, 3).join(' '), { maxWords: 3 }) });
  };

  const domain = extractKeywords([project.problem, project.description].filter(Boolean).join('\n'), 6);
  add(extractKeywords(project.problem || project.description || '', 5), 'problem');
  // The product name is deliberately left out: other repositories will not contain it, so it only hurts recall.
  add(extractKeywords(project.description || '', 5), 'description');
  for (const feature of asList(project.features).slice(0, 3)) add([...extractKeywords(feature, 3), domain[0]].filter(Boolean), 'feature');
  add([...extractKeywords(project.targetUsers || '', 2), ...domain.slice(0, 2)], 'audience');
  add([...extractKeywords(asList(project.techStack).join(' '), 2), ...domain.slice(0, 2)], 'approach');

  return plan.slice(0, maxQueries);
}

/** Merge model-suggested queries into the plan. Suggestions are sanitized and capped, never trusted. */
export function mergeSuggestedQueries(plan, suggestions, { maxQueries = 8 } = {}) {
  const seen = new Set(plan.map((p) => p.q.toLowerCase()));
  const merged = [...plan];
  for (const s of Array.isArray(suggestions) ? suggestions : []) {
    const text = typeof s === 'string' ? s : s?.q;
    const q = sanitizeQueryText(text ?? '', { maxWords: 6 });
    if (q.split(' ').length < 2 || seen.has(q.toLowerCase())) continue;
    seen.add(q.toLowerCase());
    merged.push({ q, purpose: typeof s?.purpose === 'string' ? s.purpose.slice(0, 20) : 'suggested', source: 'llm-suggestion', relaxed: sanitizeQueryText(q, { maxWords: 3 }) });
    if (merged.length >= maxQueries) break;
  }
  return merged;
}

export function normalizeRepo(item) {
  return {
    id: item.id,
    fullName: item.full_name,
    name: item.name,
    owner: item.owner?.login ?? item.full_name?.split('/')[0],
    url: item.html_url,
    description: item.description ?? '',
    language: item.language ?? null,
    topics: Array.isArray(item.topics) ? item.topics : [],
    stars: item.stargazers_count ?? 0,
    forks: item.forks_count ?? 0,
    openIssues: item.open_issues_count ?? 0,
    license: item.license?.spdx_id ?? null,
    archived: Boolean(item.archived),
    isFork: Boolean(item.fork),
    homepage: item.homepage || null,
    createdAt: item.created_at ?? null,
    updatedAt: item.updated_at ?? null,
    pushedAt: item.pushed_at ?? null,
    defaultBranch: item.default_branch ?? null,
  };
}

/** Preliminary ordering used only to decide which READMEs to fetch. NOT a similarity score. */
function preliminaryRank(candidates, ideaKeywords) {
  const maxRrf = Math.max(...candidates.map((c) => c._rrf), 1e-9);
  const ideaSet = new Set(ideaKeywords);
  for (const c of candidates) {
    const tokens = new Set(tokenize([c.name, c.description, ...c.topics].join(' ')));
    let hit = 0;
    for (const k of ideaSet) if (tokens.has(k)) hit += 1;
    const overlap = hit / Math.max(1, Math.min(ideaSet.size, 12));
    c.preliminaryScore = Number((0.6 * (c._rrf / maxRrf) + 0.4 * Math.min(1, overlap)).toFixed(4));
    delete c._rrf;
  }
  return candidates.sort((a, b) => b.preliminaryScore - a.preliminaryScore || b.stars - a.stars);
}

/**
 * Run the search plan against GitHub, dedupe, rank, and attach READMEs to the best candidates.
 * Returns candidates plus an honest coverage report (what ran, what was cached, what failed).
 */
export async function discoverRepositories({
  client,
  config,
  project,
  plan,
  maxRepos = 10,
  perQuery = 15,
  maxSearchRequests = 8,
  minResultsBeforeRelax = 3,
  fetchReadmes = true,
  excludeFullName = null,
}) {
  const cfg = config.github;
  const queries = [];
  const byId = new Map();
  const coverage = {
    sources: [],
    queriesPlanned: plan.length,
    queriesExecuted: 0,
    queriesFromCache: 0,
    queriesFailed: 0,
    queriesSkipped: 0,
    rateLimited: false,
    rateLimitResetAt: null,
    usedStaleCache: false,
    incompleteResults: false,
    candidatesFound: 0,
    candidatesWithReadme: 0,
    readmesFailed: 0,
    complete: false,
    notes: [],
  };

  let budget = maxSearchRequests;
  let stop = null; // a GitHubError that makes further calls pointless (rate limit)
  let consecutiveNetworkFailures = 0;

  async function runQuery(entry, purposeLabel, { optional = false } = {}) {
    if (optional && (stop || budget <= 0)) return null; // optional retries never count as skipped planned queries
    if (stop || budget <= 0) {
      coverage.queriesSkipped += 1;
      queries.push({ q: entry.q, purpose: purposeLabel, source: entry.source, status: 'skipped', count: 0, reason: stop ? stop.kind : 'request_budget' });
      return null;
    }
    budget -= 1;
    try {
      const res = await client.request('/search/repositories', {
        params: { q: entry.q, per_page: perQuery, page: 1 },
        ttlMs: cfg.searchTtlMs,
        kind: 'search',
        resource: 'search',
        accept: 'application/vnd.github+json',
      });
      consecutiveNetworkFailures = 0;
      const items = Array.isArray(res.data?.items) ? res.data.items : [];
      if (res.data?.incomplete_results) coverage.incompleteResults = true;
      coverage.queriesExecuted += 1;
      if (res.source === 'cache') coverage.queriesFromCache += 1;
      if (res.source === 'stale-cache') coverage.usedStaleCache = true;
      queries.push({ q: entry.q, purpose: purposeLabel, source: entry.source, status: 'ok', retrieval: res.source, count: items.length, totalCount: res.data?.total_count ?? null });
      items.forEach((item, i) => {
        if (!item?.id || !item.full_name) return;
        let c = byId.get(item.id);
        if (!c) {
          c = { ...normalizeRepo(item), matchedQueries: [], _rrf: 0, provenance: { search: new Set(), readme: null } };
          byId.set(item.id, c);
        }
        c.matchedQueries.push({ q: entry.q, purpose: purposeLabel, rank: i + 1 });
        c._rrf += 1 / (60 + i + 1);
        c.provenance.search.add(res.source);
      });
      return items.length;
    } catch (e) {
      const err = e instanceof GitHubError ? e : new GitHubError('network', 'Unexpected error while searching.');
      coverage.queriesFailed += 1;
      queries.push({ q: entry.q, purpose: purposeLabel, source: entry.source, status: 'failed', error: { kind: err.kind, message: err.message }, count: 0 });
      if (err.kind === 'rate_limit') {
        coverage.rateLimited = true;
        coverage.rateLimitResetAt = err.resetAt ? new Date(err.resetAt).toISOString() : null;
        stop = err;
      } else if (err.kind === 'auth') {
        stop = err;
      } else if (['network', 'timeout'].includes(err.kind) && ++consecutiveNetworkFailures >= 2) {
        stop = err; // GitHub looks unreachable: do not burn the remaining queries
      }
      return null;
    }
  }

  // Pass 1: every planned query gets its turn before any optional retry can use up the budget.
  const thin = [];
  for (const entry of plan) {
    const count = await runQuery(entry, entry.purpose);
    if (count !== null && count < minResultsBeforeRelax && entry.relaxed && entry.relaxed !== entry.q) thin.push(entry);
  }
  // Pass 2: queries that found almost nothing are retried with fewer terms, while budget remains.
  for (const entry of thin) {
    await runQuery({ ...entry, q: entry.relaxed }, `${entry.purpose}-relaxed`, { optional: true });
  }

  let ranked = [...byId.values()];
  if (excludeFullName) ranked = ranked.filter((c) => c.fullName.toLowerCase() !== excludeFullName.toLowerCase());
  coverage.candidatesFound = ranked.length;
  ranked = preliminaryRank(ranked, extractKeywords(projectText(project), 20)).slice(0, maxRepos);

  if (fetchReadmes) {
    let readmeStop = false;
    for (const c of ranked) {
      if (readmeStop) {
        c.readme = { status: 'skipped', reason: 'rate_limit' };
        continue;
      }
      c.readme = await fetchReadme(client, cfg, c.fullName);
      c.provenance.readme = c.readme.retrieval ?? null;
      if (c.readme.status === 'ok') coverage.candidatesWithReadme += 1;
      else if (c.readme.status === 'failed') {
        coverage.readmesFailed += 1;
        if (c.readme.errorKind === 'rate_limit') {
          readmeStop = true;
          coverage.rateLimited = true;
        }
      }
      if (c.readme.retrieval === 'stale-cache') coverage.usedStaleCache = true;
    }
  }

  for (const c of ranked) c.provenance.search = [...c.provenance.search];

  if (coverage.queriesExecuted === 0 && plan.length > 0) coverage.sources.push({ name: 'github', status: 'failed', note: stop?.message ?? 'No search completed.' });
  else if (coverage.queriesFailed || coverage.queriesSkipped || coverage.rateLimited) coverage.sources.push({ name: 'github', status: 'partial', note: stop?.message ?? 'Some queries did not run.' });
  else coverage.sources.push({ name: 'github', status: 'complete', note: 'All planned queries ran.' });

  coverage.complete = coverage.sources.every((s) => s.status === 'complete') && !coverage.usedStaleCache && !coverage.incompleteResults && coverage.readmesFailed === 0;
  if (coverage.candidatesFound === 0 && coverage.queriesExecuted > 0) {
    coverage.notes.push('No repositories matched. This does not prove that no similar solution exists: GitHub search covers only indexed public repositories and keyword matches.');
  }
  coverage.notes.push('GitHub search is keyword-based and limited to 1,000 results per query; it does not cover every repository or every line of code.');

  return { candidates: ranked, queries, coverage, stoppedBecause: stop ? { kind: stop.kind, message: stop.message, resetAt: stop.resetAt ?? null } : null };
}

async function fetchReadme(client, cfg, fullName) {
  try {
    const res = await client.request(`/repos/${fullName}/readme`, {
      ttlMs: cfg.readmeTtlMs,
      kind: 'readme',
      resource: 'core',
      accept: 'application/vnd.github.raw+json',
      raw: true,
    });
    if (typeof res.data !== 'string' || !res.data.trim()) return { status: 'missing', retrieval: res.source };
    const cleaned = cleanReadme(res.data, cfg.maxReadmeChars);
    return { status: 'ok', retrieval: res.source, ...cleaned };
  } catch (e) {
    if (e instanceof GitHubError && e.kind === 'not_found') return { status: 'missing', reason: 'no_readme' };
    const kind = e instanceof GitHubError ? e.kind : 'network';
    return { status: 'failed', errorKind: kind, reason: e.message };
  }
}

/** Fetch metadata + README for a user-supplied public repository URL. Never clones or runs anything. */
export async function fetchRepositoryByUrl({ client, config, url }) {
  const parsed = parseGitHubRepoUrl(url);
  const res = await client.request(`/repos/${parsed.owner}/${parsed.repo}`, {
    ttlMs: config.github.readmeTtlMs,
    kind: 'repo',
    resource: 'core',
  });
  const repo = normalizeRepo(res.data);
  if (res.data.private) throw new GitHubError('not_found', 'Only public repositories are supported.');
  const readme = await fetchReadme(client, config.github, repo.fullName);
  return { repo: { ...repo, readme, provenance: { metadata: res.source, readme: readme.retrieval ?? null } }, parsed };
}

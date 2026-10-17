// Aggregation: overlap matrix, differentiation assessment, and (separately) search coverage.
// These are two different questions and are never merged into one score:
//   differentiation = "what did the compared projects show?"   coverage = "how much did we actually look at?"

export function buildMatrix(project, analyzed) {
  const features = project.features ?? [];
  const columns = analyzed.map((c) => ({
    fullName: c.repo.fullName,
    url: c.repo.url,
    source: c.comparison.status, // verified-llm | retrieval-only
    cells: features.map((feature, i) => {
      const f = c.comparison.features?.[i];
      return f ? { status: f.status, implementation: f.implementation, note: f.note, evidence: f.evidence } : { status: 'uncertain', implementation: 'unknown', note: '', evidence: [] };
    }),
  }));
  const theirMap = new Map();
  for (const c of analyzed) {
    for (const t of c.comparison.theirFeatures ?? []) {
      const key = t.feature.trim().toLowerCase();
      if (!theirMap.has(key)) theirMap.set(key, { feature: t.feature, repos: [] });
      theirMap.get(key).repos.push({ fullName: c.repo.fullName, url: c.repo.url, implementation: t.implementation, evidence: t.evidence });
    }
  }
  const theirOnly = [...theirMap.values()].sort((a, b) => b.repos.length - a.repos.length);
  const rows = features.map((feature, i) => {
    const statuses = columns.map((col) => col.cells[i].status);
    const both = statuses.filter((s) => s === 'both').length;
    return { feature, coveredBy: both, summary: both > 0 ? 'covered' : statuses.includes('uncertain') ? 'unclear' : 'not found in compared repos' };
  });
  return { features, columns, rows, theirOnly };
}

export function assessDifferentiation(analyzed) {
  const verified = analyzed.filter((c) => c.comparison.status === 'verified-llm');
  const overall = (c) => c.comparison.dimensions.overall;
  const reasons = [];
  if (verified.length === 0) {
    return { level: 'undetermined', label: 'Not determined', reasons: ['No repository could be compared by a language model, so only a retrieval ranking exists. Run the analysis again when a provider is available.'] };
  }
  const high = verified.filter((c) => overall(c).level === 'high');
  const mod = verified.filter((c) => overall(c).level === 'moderate');
  if (high.length) {
    reasons.push(`${high.map((c) => c.repo.fullName).join(', ')} ${high.length === 1 ? 'is' : 'are'} rated high overall similarity with cited evidence.`);
    return { level: 'close_match_found', label: 'Close existing match found', reasons };
  }
  if (mod.length) {
    reasons.push(`${mod.length} compared ${mod.length === 1 ? 'project overlaps' : 'projects overlap'} moderately: ${mod.map((c) => c.repo.fullName).join(', ')}.`);
    return { level: 'partial_overlap', label: 'Partial overlap', reasons };
  }
  const unknown = verified.filter((c) => overall(c).level === 'unknown').length;
  reasons.push(`None of the ${verified.length} compared projects was rated above low overall similarity${unknown ? ` (${unknown} could not be judged)` : ''}.`);
  reasons.push('This does not prove the idea is unique: it only describes the projects that were found and compared.');
  return { level: 'no_close_match_found', label: 'No close match found among compared projects', reasons };
}

export function assessCoverage({ coverage, rankingMethod, analyzed, planned }) {
  const reasons = [];
  let score = 0;
  const bad = (m) => reasons.push(m);
  if (coverage.rateLimited) bad('GitHub rate limits cut the search short.');
  else score += 1;
  if (coverage.usedStaleCache) bad('Some results came from an expired cache.');
  if (coverage.queriesExecuted < 3) bad(`Only ${coverage.queriesExecuted} search ${coverage.queriesExecuted === 1 ? 'query' : 'queries'} ran.`);
  else score += 1;
  if (coverage.candidatesFound < 5) bad(`Only ${coverage.candidatesFound} candidate repositories were found.`);
  else score += 1;
  if (coverage.candidatesWithReadme < Math.ceil(coverage.candidatesFound * 0.6)) bad('Fewer than 60% of candidates had a README to compare.');
  else score += 1;
  if (!rankingMethod?.semantic) bad(rankingMethod?.backend === 'github-preliminary' ? 'Semantic ranking was unavailable (GitHub ordering used).' : 'A lexical fallback was used instead of the semantic model.');
  else score += 1;
  const llm = analyzed.filter((c) => c.comparison.status === 'verified-llm').length;
  if (llm < Math.min(3, planned)) bad(`Only ${llm} of ${planned} selected repositories were compared by a language model.`);
  else score += 1;
  const level = reasons.length === 0 ? 'good' : score >= 4 ? 'partial' : 'limited';
  reasons.push('GitHub search is keyword-based and covers public, indexed repositories only. Closed-source products, other platforms and unindexed repositories are not covered.');
  return { level, reasons };
}

import { z } from 'zod';
import { wrapUntrusted } from '../llm/promptSafety.js';
import { verifyRefs } from './evidence.js';

/**
 * Innovation Gap Map.
 *
 * Rubric (shown to the user as well): each gap is rated 1 to 5 on
 *   impact      how much closing it would set the project apart or serve users better
 *   effort      1 = a day or two, 3 = about a week, 5 = a month or more
 *   feasibility 5 = doable with free tools and public data, 1 = needs data/research we do not have
 * priority = impact x feasibility / effort, scaled to 0-10 (computed by code, never by the model).
 */
export const RUBRIC = {
  impact: '1 = minor polish, 3 = clear user benefit, 5 = changes how the project is perceived or used',
  effort: '1 = a day or two, 3 = about a week, 5 = a month or more',
  feasibility: '5 = doable with free tools and public data, 3 = possible with some risk, 1 = needs data or research not available',
  priority: 'impact x feasibility / effort, scaled to 0-10. A guide for ordering, not a measurement.',
};

export function priorityOf({ impact, effort, feasibility }) {
  if (![impact, effort, feasibility].every((n) => Number.isFinite(n))) return null;
  return Number(((impact * feasibility) / effort / 2.5).toFixed(1)); // max 5*5/1 = 25 -> /2.5 = 10
}
const clamp = (n) => (Number.isFinite(Number(n)) ? Math.min(5, Math.max(1, Math.round(Number(n)))) : null);

/** Gaps derivable from verified comparison data alone (no model needed). */
export function deterministicGaps(project, matrix, analyzed) {
  const compared = matrix.columns.length;
  const gaps = [];
  const names = (pred) => matrix.columns.filter(pred).map((c) => c.fullName);
  matrix.rows.forEach((row, i) => {
    const holders = matrix.columns.filter((c) => c.cells[i].status === 'both');
    if (compared >= 2 && row.coveredBy === 0 && !matrix.columns.some((c) => c.cells[i].status === 'uncertain')) {
      gaps.push({ kind: 'open_space', title: `"${row.feature}" was not found in any compared repository`, description: `None of the ${compared} compared repositories showed this capability in the evidence retrieved. This suggests open space, but only within what was searched.`, basis: [{ type: 'matrix', repos: names(() => true) }], confidence: 'medium' });
    } else if (row.coveredBy >= 2) {
      gaps.push({ kind: 'crowded', title: `"${row.feature}" is already common`, description: `${row.coveredBy} compared repositories document this capability (${holders.map((c) => c.fullName).join(', ')}). It is unlikely to be a differentiator by itself.`, basis: holders.map((c) => ({ type: 'cell', repo: c.fullName, feature: row.feature, evidence: c.cells[i].evidence })), confidence: 'high' });
    }
  });
  // Only projects that are actually close competitors say anything about what users expect; a loosely related repo's extras are noise.
  const close = new Set(analyzed.filter((a) => ['moderate', 'high'].includes(a.comparison.dimensions?.overall?.level)).map((a) => a.repo.fullName));
  for (const t of matrix.theirOnly) {
    const documented = t.repos.filter((r) => r.implementation === 'documented' && close.has(r.fullName));
    if (documented.length) {
      gaps.push({ kind: 'missing_in_mine', title: `Existing projects offer "${t.feature}", which the proposal lacks`, description: `${documented.map((r) => r.fullName).join(', ')} document${documented.length === 1 ? 's' : ''} this capability. Users may expect it.`, basis: documented.map((r) => ({ type: 'their_feature', repo: r.fullName, feature: t.feature, evidence: r.evidence })), confidence: 'high' });
    }
  }
  return gaps.slice(0, 12).map((g, i) => ({ id: `g${i + 1}`, ...g }));
}

const GapEnrichSchema = z.object({
  gaps: z.array(z.object({
    id: z.string(), whyItMatters: z.string().optional(), improvement: z.string().optional(),
    impact: z.any().optional(), effort: z.any().optional(), feasibility: z.any().optional(), risks: z.array(z.string()).optional(),
  })).default([]),
  newGaps: z.array(z.object({
    title: z.string(), description: z.string(), whyItMatters: z.string().optional(), improvement: z.string().optional(),
    impact: z.any().optional(), effort: z.any().optional(), feasibility: z.any().optional(), risks: z.array(z.string()).optional(),
    repo: z.string().optional(), evidence: z.array(z.object({ id: z.string(), quote: z.string().optional() })).optional(),
  })).default([]),
});

const SYSTEM = `You help a student team make a project idea more distinctive. You receive gap candidates derived from a comparison with existing GitHub projects.
Return JSON: {"gaps":[{"id":"g1","whyItMatters":"<1-2 sentences>","improvement":"<concrete, buildable proposal>","impact":1-5,"effort":1-5,"feasibility":1-5,"risks":["..."]}],
 "newGaps":[{"title":"","description":"","repo":"<owner/name the evidence comes from>","evidence":[{"id":"E1","quote":"<verbatim>"}],"whyItMatters":"","improvement":"","impact":1-5,"effort":1-5,"feasibility":1-5,"risks":[]}]}
Rating scales: impact 5 = changes how the project is perceived; effort 1 = a day or two, 5 = a month or more; feasibility 5 = doable with free tools and public data.
Rules: include one entry in "gaps" for every candidate id. "newGaps" (at most 3) must cite a verbatim quote from an evidence item of the named repository, such as a stated limitation or TODO. Do not invent facts about repositories. The team has a hackathon timeline and free tools only.`;

export function gapDigest(project, gaps, analyzed) {
  const lines = [`Proposal: ${[project.name, project.description || project.problem].filter(Boolean).join(' - ').slice(0, 500)}`, `Proposed features: ${(project.features ?? []).join('; ').slice(0, 600)}`, 'Gap candidates:'];
  for (const g of gaps) lines.push(`${g.id} [${g.kind}] ${g.title}: ${g.description}`.slice(0, 400));
  const ev = [];
  for (const c of analyzed.filter((a) => a.comparison.status === 'verified-llm').slice(0, 4)) {
    if (c.comparison.summary) lines.push(`${c.repo.fullName}: ${c.comparison.summary}`.slice(0, 300));
    for (const e of c.evidence.filter((x) => x.kind === 'readme').slice(0, 2)) ev.push(wrapUntrusted({ id: `${c.repo.fullName}|${e.id}`, source: e.source, text: e.text, maxChars: 350 }));
  }
  return `${wrapUntrusted({ id: 'digest', source: 'analysis', text: lines.join('\n'), maxChars: 3500 })}\n\nRepository evidence (id = repo|evidenceId):\n${ev.join('\n')}`;
}

function finalize(g) {
  const impact = clamp(g.impact), effort = clamp(g.effort), feasibility = clamp(g.feasibility);
  return { ...g, impact, effort, feasibility, priority: priorityOf({ impact, effort, feasibility }) };
}

/** Build the gap map. Always returns deterministic gaps; the model only adds rationale, ratings and a few evidenced extras. */
export async function buildGapMap({ project, matrix, analyzed, router }) {
  const base = deterministicGaps(project, matrix, analyzed).map((g) => ({ ...g, whyItMatters: null, improvement: null, risks: [], source: 'derived-from-comparison', enriched: false }));
  const out = { rubric: RUBRIC, gaps: base.map(finalize), enrichment: { used: false, provider: null, model: null, cached: false, reason: null } };
  if (!router || base.length === 0 && analyzed.every((a) => a.comparison.status !== 'verified-llm')) {
    out.enrichment.reason = base.length === 0 ? 'no_gaps_derivable' : 'no_router';
    return out;
  }
  try {
    const r = await router.run({ task: 'final_report', system: SYSTEM, user: gapDigest(project, base, analyzed), schema: GapEnrichSchema });
    out.enrichment = { used: true, provider: r.provider, model: r.model, cached: Boolean(r.cached), reason: null };
    const byId = new Map(r.data.gaps.map((g) => [g.id, g]));
    out.gaps = base.map((g) => {
      const e = byId.get(g.id);
      return finalize(e ? { ...g, whyItMatters: e.whyItMatters ?? null, improvement: e.improvement ?? null, impact: e.impact, effort: e.effort, feasibility: e.feasibility, risks: (e.risks ?? []).slice(0, 4), enriched: true } : g);
    });
    let n = base.length;
    for (const ng of r.data.newGaps.slice(0, 3)) {
      const cand = analyzed.find((a) => a.repo.fullName === ng.repo);
      if (!cand) continue;
      const { kept } = verifyRefs(ng.evidence, cand.evidence);
      if (!kept.length) continue; // an extra gap without a verified quote is dropped
      n += 1;
      out.gaps.push(finalize({ id: `g${n}`, kind: 'stated_limitation', title: ng.title.slice(0, 160), description: ng.description.slice(0, 500), basis: [{ type: 'quote', repo: ng.repo, evidence: kept }], confidence: 'medium', whyItMatters: ng.whyItMatters ?? null, improvement: ng.improvement ?? null, impact: ng.impact, effort: ng.effort, feasibility: ng.feasibility, risks: (ng.risks ?? []).slice(0, 4), source: 'model-proposed-with-verified-quote', enriched: true }));
    }
  } catch (e) {
    out.enrichment.reason = e?.code ?? e?.kind ?? 'error';
    out.enrichment.message = e?.message;
  }
  return out;
}

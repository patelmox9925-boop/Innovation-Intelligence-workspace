import { DIMENSIONS, DimStrip, LevelPill, Mono, Pill, Skeleton, TokenLine, fmt } from '../components/ui.jsx';

const DIM_LABEL = Object.fromEntries(DIMENSIONS);

const DIFF_TONE = { close_match_found: 'warn', partial_overlap: 'accent', no_close_match_found: 'ok', undetermined: 'idle' };
const COV_TONE = { good: 'ok', partial: 'warn', limited: 'bad' };
const COV_WORD = { good: 'Good coverage', partial: 'Partial coverage', limited: 'Limited coverage' };

const DIFF_MARK = { close_match_found: '◆', partial_overlap: '◐', no_close_match_found: '○', undetermined: '?' };
const DIFF_RING = { close_match_found: 'border-warn/40', partial_overlap: 'border-accent/40', no_close_match_found: 'border-ok/40', undetermined: 'border-line-strong' };

function Panel({ title, question, pill, items }) {
  return (
    <div className="min-w-0">
      <p className="text-sm text-muted">{question}</p>
      <h3 className="mt-1 flex flex-wrap items-center gap-2 text-base font-semibold">{title}{pill}</h3>
      <ul className="mt-3 space-y-2 text-sm text-muted">
        {items.map((t, i) => <li key={i} className="flex gap-2"><span aria-hidden="true" className="mt-2 size-1 shrink-0 rounded-full bg-faint" /><span>{t}</span></li>)}
      </ul>
    </div>
  );
}

/** One plain-language line. It never claims uniqueness: "no close match" is always tied to what was searched. */
function takeaway(as, closest, topGap) {
  const gap = topGap ? topGap.title.replace(/\.$/, '') : null;
  switch (as.differentiation.level) {
    case 'close_match_found':
      return `A close match exists${closest ? ` (${closest.repo.fullName})` : ''}. Differentiate before you build.${gap ? ` Best opening to act on: ${gap}.` : ''}`;
    case 'partial_overlap':
      return `Parts of your idea already exist in other projects.${gap ? ` Best opening to act on: ${gap}.` : ''}`;
    case 'no_close_match_found':
      return `No close match among the projects compared. That is not proof of uniqueness: search coverage was ${as.searchCoverage.level}.`;
    default:
      return 'There was not enough evidence to judge overlap yet. Check search coverage below.';
  }
}

function MatchCard({ c, onOpen }) {
  const cmp = c.comparison;
  return (
    <li className="min-w-0 rounded-panel border border-line bg-surface p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-mono text-xs text-faint">#{c.rank} closest</p>
          <a href={c.repo.url} target="_blank" rel="noreferrer" className="mt-0.5 block truncate font-medium hover:text-accent" title={c.repo.fullName}>{c.repo.fullName}</a>
          <p className="mt-0.5 text-xs text-muted">{fmt(c.repo.stars)} stars{c.repo.language ? ` · ${c.repo.language}` : ''}</p>
        </div>
        <LevelPill level={cmp.dimensions.overall.level} />
      </div>
      <div className="mt-3"><DimStrip dimensions={cmp.dimensions} compact /></div>
      {cmp.status !== 'verified-llm' && <p className="mt-2 text-xs text-warn">Retrieval only, not model-verified</p>}
      <button type="button" onClick={() => onOpen(c.repo.fullName)} className="mt-3 text-xs text-accent underline underline-offset-2">See the evidence</button>
    </li>
  );
}

function HeroSkeleton() {
  return (
    <div className="rounded-panel border border-line p-6" role="status" aria-label="Assessment in progress">
      <Skeleton className="h-4 w-40" />
      <Skeleton className="mt-3 h-7 w-72 max-w-full" />
      <Skeleton className="mt-3 h-4 w-full max-w-xl" />
      <div className="mt-6 grid gap-3 md:grid-cols-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-36" />)}</div>
      <p className="mt-4 text-sm text-muted">The verdict appears once the comparison finishes.</p>
    </div>
  );
}

export default function Overview({ a, onEvidence = () => {}, onTab = () => {} }) {
  const r = a.result;
  const cov = r.coverage;
  const as = r.assessment;
  const top = (r.candidates ?? []).filter((c) => c.comparison).slice(0, 3);
  // An "opening" is a gap you can move into; "already common" (crowded) gaps are warnings, not openings.
  const byPriority = [...(r.gapMap?.gaps ?? [])].sort((x, y) => (y.priority ?? -1) - (x.priority ?? -1));
  const topGap = byPriority.find((g) => g.kind !== 'crowded') ?? null;
  return (
    <div className="space-y-10">
      {r.dataLabel === 'demo' && (
        <p className="rounded-panel border border-warn/40 bg-warn/5 p-3 text-sm text-warn">Demo mode: every repository and every model answer on this page is simulated. None of it describes real projects.</p>
      )}
      {r.warnings?.map((w) => <p key={w.code} role="status" className="rounded-panel border border-warn/40 bg-warn/5 p-3 text-sm text-warn">{w.message}</p>)}

      {as ? (
        <section aria-labelledby="verdict" className={`rounded-panel border bg-gradient-to-b from-raised/60 to-transparent p-5 sm:p-6 ${DIFF_RING[as.differentiation.level] ?? 'border-line'}`}>
          <p className="text-sm text-muted">Verdict, based on the projects compared</p>
          <h2 id="verdict" className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-2 text-2xl font-semibold tracking-tight">
            <span aria-hidden="true" className="font-mono text-xl text-accent">{DIFF_MARK[as.differentiation.level]}</span>
            {as.differentiation.label}
            <Pill tone={COV_TONE[as.searchCoverage.level]}>{COV_WORD[as.searchCoverage.level]}</Pill>
          </h2>
          <p className="mt-2 max-w-3xl text-base">{takeaway(as, top[0], topGap)}</p>

          {top.length > 0 && (
            <>
              <h3 className="mt-6 text-sm font-medium text-muted">Closest projects</h3>
              <ul className="mt-2 grid gap-3 md:grid-cols-3">{top.map((c) => <MatchCard key={c.repo.fullName} c={c} onOpen={onEvidence} />)}</ul>
            </>
          )}

          {topGap && (
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-panel border border-line bg-surface px-4 py-3">
              <p className="min-w-0 text-sm"><span className="text-muted">Top innovation gap: </span><span className="font-medium">{topGap.title}</span>{topGap.priority != null && <span className="ml-2 font-mono text-xs text-faint">priority {topGap.priority}</span>}</p>
              <button type="button" onClick={() => onTab('gaps')} className="text-sm text-accent underline underline-offset-2">Open the gap map</button>
            </div>
          )}
          <div className="mt-4"><TokenLine usage={r.tokenUsage} /></div>
        </section>
      ) : (
        <HeroSkeleton />
      )}

      {as && (
        <div className="grid gap-8 md:grid-cols-2 md:divide-x md:divide-line">
          <Panel question="Why this verdict?" title="Differentiation" pill={<Pill tone={DIFF_TONE[as.differentiation.level]}>{as.differentiation.label}</Pill>} items={as.differentiation.reasons} />
          <div className="md:pl-8">
            <Panel question="How much did the search actually cover?" title="Search coverage" pill={<Pill tone={COV_TONE[as.searchCoverage.level]}>{COV_WORD[as.searchCoverage.level]}</Pill>} items={as.searchCoverage.reasons} />
          </div>
        </div>
      )}

      {as?.disagreements?.length > 0 && (
        <section>
          <h3 className="text-base font-semibold">Second opinion disagreed</h3>
          <p className="mt-1 text-sm text-muted">A different model rated the same evidence without seeing the first answer. Where they differ, treat the rating as uncertain.</p>
          <ul className="mt-3 space-y-1 text-sm">
            {as.disagreements.map((d) => (
              <li key={d.repo}><Mono>{d.repo}</Mono>: {d.disagreements.map((x) => `${DIM_LABEL[x.dimension] ?? x.dimension}: ${x.first} vs ${x.second}`).join('; ')}</li>
            ))}
          </ul>
        </section>
      )}

      {cov && (
        <details className="group rounded-panel border border-line px-4 py-3">
          <summary className="cursor-pointer text-base font-semibold">What was searched <span className="text-sm font-normal text-muted">({cov.candidatesFound} repositories from {cov.queriesExecuted} searches)</span></summary>
          <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-4">
            {[
              ['Queries run', `${cov.queriesExecuted} of ${cov.queriesPlanned}`],
              ['Answered from cache', cov.queriesFromCache],
              ['Repositories found', cov.candidatesFound],
              ['With a README', cov.candidatesWithReadme],
            ].map(([k, v]) => (
              <div key={k}><dt className="text-xs text-muted">{k}</dt><dd className="mt-0.5 font-mono text-base">{v}</dd></div>
            ))}
          </dl>
          {r.planner?.queries?.length > 0 && (
            <details className="mt-4">
              <summary className="cursor-pointer text-sm text-muted hover:text-text">Search queries used ({r.planner.queries.length})</summary>
              <ul className="mt-2 space-y-1 text-sm">
                {r.queries?.map((q, i) => (
                  <li key={i} className="flex flex-wrap items-baseline gap-2"><Mono>{q.q}</Mono><span className="text-xs text-muted">{q.source === 'llm-suggestion' ? 'suggested by a model' : 'rule-based'}{q.status ? `, ${q.status}` : ''}</span></li>
                )) ?? r.planner.queries.map((q, i) => <li key={i}><Mono>{q.q}</Mono></li>)}
              </ul>
            </details>
          )}
          <ul className="mt-4 space-y-1 text-xs text-muted">{cov.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
        </details>
      )}

      {r.ranking && (
        <p className="text-xs text-muted">
          Ranking method: <Mono>{r.ranking.backend}</Mono>{r.ranking.semantic ? ' (semantic)' : ' (not semantic)'}. {r.ranking.note}
        </p>
      )}
    </div>
  );
}

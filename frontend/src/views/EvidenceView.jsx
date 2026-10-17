import { useEffect } from 'react';
import { LevelPill, Mono, Quote } from '../components/ui.jsx';
import { InlineMarkdown } from '../components/Markdown.jsx';

const DIM_LABEL = { problem: 'Problem', targetUsers: 'Target users', features: 'Features', technicalApproach: 'Technical approach', overall: 'Overall' };

export default function EvidenceView({ a, focus, setFocus }) {
  const compared = a.result.candidates.filter((c) => c.comparison);
  useEffect(() => { if (!focus && compared[0]) setFocus(compared[0].repo.fullName); }, [focus, compared, setFocus]);
  if (!compared.length) return <p className="text-sm text-muted" role="status">Evidence appears once a repository has been compared.</p>;
  const c = compared.find((x) => x.repo.fullName === focus) ?? compared[0];
  const cmp = c.comparison;
  const flagged = cmp.flags?.length ?? 0;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-8 md:grid-cols-[14rem_minmax(0,1fr)]">
      <nav aria-label="Repositories" className="min-w-0 md:border-r md:border-line md:pr-4">
        <ul className="flex gap-1 overflow-x-auto md:block md:space-y-1">
          {compared.map((x) => (
            <li key={x.repo.fullName} className="shrink-0">
              <button type="button" aria-current={x.repo.fullName === c.repo.fullName} onClick={() => setFocus(x.repo.fullName)} className={`w-full rounded-control px-3 py-2 text-left text-sm ${x.repo.fullName === c.repo.fullName ? 'bg-raised text-text' : 'text-muted hover:bg-raised hover:text-text'}`}>
                <span className="block break-all font-mono text-xs">{x.repo.fullName}</span>
                <span className="mt-1 block"><LevelPill level={x.comparison.dimensions.overall.level} /></span>
              </button>
            </li>
          ))}
        </ul>
      </nav>

      <div className="min-w-0 space-y-8">
        <header>
          <h3 className="text-lg font-semibold"><a href={c.repo.url} target="_blank" rel="noreferrer" className="break-all hover:text-accent">{c.repo.fullName}</a></h3>
          <p className="mt-1 text-sm text-muted">
            {cmp.status === 'verified-llm'
              ? <>Judged by <Mono>{cmp.provider}</Mono> / <Mono>{cmp.model}</Mono>{cmp.cached ? ' (cached answer)' : ''}. Every quote below was checked against the text we sent. {flagged > 0 && `${flagged} claim${flagged === 1 ? ' was' : 's were'} downgraded or dropped because no quote supported ${flagged === 1 ? 'it' : 'them'}.`}</>
              : 'No language model comparison exists for this repository, so no similarity claims are made beyond the retrieval ranking.'}
          </p>
        </header>

        <section>
          <h4 className="text-sm font-semibold">Similarity by dimension</h4>
          <dl className="mt-3 divide-y divide-line border-y border-line">
            {Object.entries(DIM_LABEL).map(([k, label]) => {
              const d = cmp.dimensions[k];
              return (
                <div key={k} className="grid gap-2 py-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
                  <dt className="flex items-center gap-2 text-sm">{label} <LevelPill level={d.level} /></dt>
                  <dd className="space-y-2 text-sm">
                    <p className="leading-relaxed text-muted">{d.reason ? <InlineMarkdown>{d.reason}</InlineMarkdown> : 'No explanation given.'}</p>
                    {d.unsupported && <p className="text-xs text-warn">The model claimed more similarity here but gave no verifiable quote, so this is shown as unknown.</p>}
                    {d.evidence?.map((e, i) => <Quote key={i} source={`${e.id}: ${e.source}`} url={e.url}>{e.quote}</Quote>)}
                    {d.level === 'low' && !d.evidence?.length && <p className="text-xs text-faint">A low rating rests on little overlap in the evidence; absence cannot be quoted.</p>}
                  </dd>
                </div>
              );
            })}
          </dl>
        </section>

        {cmp.features.length > 0 && (
          <section>
            <h4 className="text-sm font-semibold">Your features in this repository</h4>
            <ul className="mt-3 space-y-4">
              {cmp.features.map((f) => (
                <li key={f.feature}>
                  <p className="text-sm"><span className="font-medium">{f.feature}</span> <span className="text-muted">- {f.status === 'both' ? 'shared' : f.status === 'only_mine' ? 'not shown in evidence' : 'unclear'}{f.implementation !== 'unknown' ? `, ${f.implementation}` : ''}</span></p>
                  {f.note && <p className="text-sm leading-relaxed text-muted"><InlineMarkdown>{f.note}</InlineMarkdown></p>}
                  <div className="mt-1.5 space-y-2">{f.evidence.map((e, i) => <Quote key={i} source={`${e.id}: ${e.source}`} url={e.url}>{e.quote}</Quote>)}</div>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section>
          <h4 className="text-sm font-semibold">Source passages sent to the model</h4>
          <p className="mt-1 text-xs text-muted">Only these excerpts were used. Anything not here was not seen.</p>
          <ul className="mt-3 space-y-3">
            {c.evidence.map((e) => (
              <li key={e.id} className="rounded-panel border border-line p-3">
                <p className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                  <span><Mono>{e.id}</Mono> {e.source}{e.similarity != null ? `, retrieval similarity ${e.similarity}` : ''}</span>
                  {e.url && <a className="text-accent underline underline-offset-2" href={e.url} target="_blank" rel="noreferrer">Open on GitHub</a>}
                </p>
                <p className="mt-2 whitespace-pre-wrap break-words text-sm text-muted">{e.text}</p>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}

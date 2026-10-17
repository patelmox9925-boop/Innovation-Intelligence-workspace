import { InlineMarkdown } from '../components/Markdown.jsx';
import { Button, DIMENSIONS, DimStrip, LevelPill, Mono, Pill, fmt } from '../components/ui.jsx';

const DIM_LABEL = Object.fromEntries(DIMENSIONS);

export default function Candidates({ a, onEvidence }) {
  const list = a.result.candidates;
  const method = a.result.ranking;
  return (
    <div>
      <p className="max-w-2xl text-sm text-muted">
        Ordered by relative similarity to your idea{method && !method.semantic ? ' (lexical ranking: shared wording, not meaning)' : ''}. The closest {list.filter((c) => c.comparison).length} were compared in depth; the rest are listed for completeness.
      </p>
      <ul className="mt-4 divide-y divide-line border-y border-line">
        {list.map((c) => {
          const cmp = c.comparison;
          const verified = cmp?.status === 'verified-llm';
          return (
            <li key={c.repo.fullName} className="py-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-base font-semibold">
                    <span className="font-mono text-xs font-normal text-faint">#{c.rank}</span>
                    <a href={c.repo.url} target="_blank" rel="noreferrer" className="break-all hover:text-accent">{c.repo.fullName}</a>
                  </h3>
                  <p className="mt-1 max-w-2xl text-sm text-muted">{c.repo.description || 'No description.'}</p>
                  <p className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
                    {c.repo.language && <span>{c.repo.language}</span>}
                    <span>{fmt(c.repo.stars)} stars</span>
                    {c.repo.pushedAt && <span>pushed {c.repo.pushedAt.slice(0, 10)}</span>}
                    {c.repo.archived && <span className="text-warn">archived</span>}
                    <span>README: {c.repo.readme.status}{c.repo.readme.retrieval && c.repo.readme.retrieval !== 'network' ? ` (${c.repo.readme.retrieval})` : ''}</span>
                  </p>
                </div>
                <div className="flex flex-col items-start gap-1.5 sm:items-end">
                  {cmp ? <LevelPill level={cmp.dimensions.overall.level} prefix="Overall" /> : c.retrieval.band ? <LevelPill level={c.retrieval.band} prefix="Retrieval" /> : <Pill>Ranked by GitHub order</Pill>}
                  <Pill tone={verified ? 'ok' : cmp ? 'warn' : 'idle'} title={verified ? 'A language model compared this repository using cited README evidence, and each quote was checked against the text.' : undefined}>
                    {verified ? `Compared by ${cmp.provider}` : cmp ? 'Retrieval only, not model-verified' : 'Not compared in depth'}
                  </Pill>
                </div>
              </div>

              {cmp && (
                <div className="mt-3">
                  <div className="rounded-panel border border-line bg-surface px-3 py-2.5"><DimStrip dimensions={cmp.dimensions} /></div>
                  {cmp.summary && <p className="mt-3 max-w-[72ch] text-sm leading-relaxed"><InlineMarkdown>{cmp.summary}</InlineMarkdown></p>}
                  {c.validation && !c.validation.skipped && (
                    <p className={`mt-2 text-sm ${c.validation.agree ? 'text-muted' : 'text-warn'}`}>
                      {c.validation.agree
                        ? `A second model (${c.validation.provider}) rated the same evidence and agreed.`
                        : `A second model (${c.validation.provider}) disagreed on ${c.validation.disagreements.map((d) => `${DIM_LABEL[d.dimension] ?? d.dimension} (${d.first} vs ${d.second})`).join(', ')}.`}
                    </p>
                  )}
                  {cmp.failure && <p className="mt-2 text-xs text-muted">Why no model comparison: {cmp.failure.message}</p>}
                  <div className="mt-3"><Button onClick={() => onEvidence(c.repo.fullName)}>View evidence</Button></div>
                </div>
              )}
              {c.retrieval?.components && (
                <p className="mt-2 text-xs text-faint">Ranking signals: semantic <Mono>{c.retrieval.components.semantic}</Mono>, keyword <Mono>{c.retrieval.components.keyword}</Mono>, metadata <Mono>{c.retrieval.components.metadata}</Mono>. These order the list; they are not a probability of duplication.</p>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

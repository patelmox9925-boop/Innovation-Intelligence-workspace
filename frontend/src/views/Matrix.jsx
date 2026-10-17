import { useState } from 'react';
import { Mono, Quote } from '../components/ui.jsx';
import { InlineMarkdown } from '../components/Markdown.jsx';

const CELL = {
  both: { mark: '■', text: 'Shared', cls: 'text-warn', bg: 'bg-warn/10 hover:bg-warn/20', hint: 'The repository documents this too (quote verified).' },
  only_mine: { mark: '□', text: 'Yours only', cls: 'text-ok', bg: 'bg-ok/5 hover:bg-ok/10', hint: 'Not shown in the evidence retrieved. This does not prove the repository lacks it.' },
  uncertain: { mark: '◧', text: 'Unclear', cls: 'text-muted', bg: 'hover:bg-raised', hint: 'The evidence was not enough to decide.' },
};

function Legend() {
  return (
    <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted" aria-label="Legend">
      {Object.values(CELL).map((c) => <li key={c.text} className="flex items-center gap-1.5"><span aria-hidden="true" className={`font-mono ${c.cls}`}>{c.mark}</span><span>{c.text}<span className="text-faint">: {c.hint.split('.')[0].toLowerCase()}</span></span></li>)}
    </ul>
  );
}
const IMPL = { documented: 'documented', planned: 'planned', unknown: '' };

export default function Matrix({ a, onEvidence }) {
  const m = a.result.matrix;
  const [pick, setPick] = useState(null);
  if (!m || m.columns.length === 0) return <p className="text-sm text-muted" role="status">The overlap matrix appears once at least one repository is compared.</p>;
  if (m.features.length === 0) return <p className="text-sm text-muted">Add key features (one per line) to your idea to get a feature-by-feature comparison.</p>;
  const cell = pick ? m.columns[pick.c]?.cells[pick.r] : null;

  return (
    <div className="space-y-10">
      <section>
        <p className="max-w-2xl text-sm text-muted">Each row is one of your features. A cell says whether the repository's README shows the same capability. Select a cell to see the quote behind it.</p>
        <Legend />
        <div className="relative mt-4 overflow-x-auto">
          <table className="w-full min-w-[40rem] border-collapse text-sm">
            <caption className="sr-only">Feature overlap between your idea and similar projects</caption>
            <thead>
              <tr className="border-b border-line-strong text-left">
                <th scope="col" className="sticky left-0 z-10 bg-ink py-2 pr-4 font-medium">Your feature</th>
                {m.columns.map((c) => (
                  <th key={c.fullName} scope="col" className="px-3 py-2 font-medium align-bottom">
                    <a href={c.url} target="_blank" rel="noreferrer" title={c.fullName} className="block min-w-[7rem] font-mono text-xs [overflow-wrap:anywhere] hover:text-accent">{c.fullName.split('/')[1]}<span className="block font-sans text-[0.7rem] font-normal text-faint">{c.fullName.split('/')[0]}</span></a>
                    {c.source !== 'verified-llm' && <span className="block text-xs font-normal text-warn">not model-verified</span>}
                  </th>
                ))}
                <th scope="col" className="py-2 pl-3 text-right font-medium">Shared by</th>
              </tr>
            </thead>
            <tbody>
              {m.features.map((f, r) => (
                <tr key={f} className="border-b border-line">
                  <th scope="row" className="sticky left-0 z-10 max-w-[16rem] bg-ink py-3 pr-4 text-left font-normal">{f}</th>
                  {m.columns.map((c, ci) => {
                    const x = c.cells[r];
                    const s = CELL[x.status] ?? CELL.uncertain;
                    const active = pick?.r === r && pick?.c === ci;
                    return (
                      <td key={c.fullName} className="px-3 py-1.5">
                        <button type="button" title={s.hint} aria-pressed={active} onClick={() => setPick(active ? null : { r, c: ci })} className={`w-full rounded-control px-2 py-1.5 text-left ${s.bg} ${active ? 'ring-1 ring-accent' : ''}`}>
                          <span className={s.cls}><span aria-hidden="true" className="mr-1.5 font-mono">{s.mark}</span>{s.text}</span>
                          {IMPL[x.implementation] && <span className="block text-xs text-faint">{IMPL[x.implementation]}</span>}
                        </button>
                      </td>
                    );
                  })}
                  <td className="py-3 pl-3 text-right">
                    <span className="font-mono text-xs text-muted">{m.rows[r].coveredBy}/{m.columns.length}</span>
                    <span aria-hidden="true" className="ml-auto mt-1 block h-1 w-14 overflow-hidden rounded-full bg-line"><span className="block h-full bg-warn" style={{ width: `${(m.rows[r].coveredBy / Math.max(1, m.columns.length)) * 100}%` }} /></span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div aria-live="polite" className="mt-4 min-h-[4rem]">
          {pick && cell && (
            <div className="rounded-panel border border-line bg-surface p-4">
              <p className="text-sm"><span className="font-medium">{m.features[pick.r]}</span> in <Mono>{m.columns[pick.c].fullName}</Mono>: <span className={CELL[cell.status].cls}>{CELL[cell.status].text}</span></p>
              {cell.note && <p className="mt-1 text-sm leading-relaxed text-muted"><InlineMarkdown>{cell.note}</InlineMarkdown></p>}
              <div className="mt-3 space-y-3">
                {cell.evidence.length ? cell.evidence.map((e, i) => <Quote key={i} source={e.source} url={e.url}>{e.quote}</Quote>) : <p className="text-sm text-muted">No quote: this status rests on the absence of evidence, which is not proof.</p>}
              </div>
              <button type="button" className="mt-3 text-sm text-accent underline underline-offset-2" onClick={() => onEvidence(m.columns[pick.c].fullName)}>Open all evidence for this repository</button>
            </div>
          )}
        </div>
      </section>

      <section>
        <h3 className="text-base font-semibold">In existing projects but not in your idea</h3>
        <p className="mt-1 text-sm text-muted">Capabilities documented by the compared repositories that your feature list does not mention. Users may expect them.</p>
        {m.theirOnly.length === 0 ? (
          <p className="mt-3 text-sm text-muted">None were found with a verifiable quote.</p>
        ) : (
          <ul className="mt-3 divide-y divide-line border-y border-line">
            {m.theirOnly.map((t) => (
              <li key={t.feature} className="py-3">
                <p className="text-sm font-medium">{t.feature}</p>
                <p className="mt-1 text-xs text-muted">{t.repos.map((r) => `${r.fullName}${r.implementation === 'documented' ? '' : ` (${r.implementation})`}`).join(', ')}</p>
                <div className="mt-2">{t.repos[0].evidence[0] && <Quote source={t.repos[0].evidence[0].source} url={t.repos[0].evidence[0].url}>{t.repos[0].evidence[0].quote}</Quote>}</div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

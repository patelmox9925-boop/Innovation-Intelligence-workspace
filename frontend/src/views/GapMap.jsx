import { Fragment, useMemo, useState } from 'react';
import { Button, Pill, Quote } from '../components/ui.jsx';
import { InlineMarkdown } from '../components/Markdown.jsx';

const KIND = {
  open_space: ['Open space', 'accent'],
  crowded: ['Already common', 'warn'],
  missing_in_mine: ['Missing from your idea', 'warn'],
  stated_limitation: ['Stated limitation', 'accent'],
};
const COLS = [['priority', 'Priority'], ['impact', 'Impact'], ['effort', 'Effort'], ['feasibility', 'Feasibility']];

const QUADRANTS = [
  { x: 0, y: 0, label: 'Quick wins', hint: 'high impact, low effort' },
  { x: 1, y: 0, label: 'Big bets', hint: 'high impact, high effort' },
  { x: 0, y: 1, label: 'Fill-ins', hint: 'low impact, low effort' },
  { x: 1, y: 1, label: 'Later', hint: 'low impact, high effort' },
];

/** Impact (up) vs effort (right). Each point carries its number, so the chart reads without color. */
function GapChart({ gaps, num, open, selected, onPick }) {
  const pts = gaps.filter((g) => g.impact != null && g.effort != null);
  if (pts.length === 0) return null;
  const W = 520, H = 300, P = { l: 44, r: 16, t: 16, b: 40 };
  const x = (e) => P.l + ((e - 0.5) / 5) * (W - P.l - P.r);
  const y = (i) => P.t + ((5.5 - i) / 5) * (H - P.t - P.b);
  const seen = new Map();
  const placed = pts.map((g) => {
    const key = `${g.effort}|${g.impact}`;
    const k = seen.get(key) ?? 0;
    seen.set(key, k + 1);
    const ang = k * 2.2;
    return { g, cx: x(g.effort) + (k ? Math.cos(ang) * 14 : 0), cy: y(g.impact) + (k ? Math.sin(ang) * 14 : 0) };
  });
  const midX = x(3), midY = y(3);
  return (
    <figure className="mt-5 rounded-panel border border-line bg-surface p-3 sm:p-4">
      <figcaption className="mb-2 flex flex-wrap items-baseline justify-between gap-2 text-sm">
        <span className="font-medium">Impact vs effort</span>
        <span className="text-xs text-muted">Numbers match the # column. Select a point to open that gap.</span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} className="mx-auto h-auto w-full max-w-2xl" role="group" aria-label={`Scatter chart of ${pts.length} gaps by impact and effort`}>
        <rect x={P.l} y={P.t} width={midX - P.l} height={midY - P.t} className="fill-ok/5" />
        <line x1={midX} x2={midX} y1={P.t} y2={H - P.b} className="stroke-line-strong" strokeDasharray="3 4" />
        <line x1={P.l} x2={W - P.r} y1={midY} y2={midY} className="stroke-line-strong" strokeDasharray="3 4" />
        <line x1={P.l} x2={W - P.r} y1={H - P.b} y2={H - P.b} className="stroke-line" />
        <line x1={P.l} x2={P.l} y1={P.t} y2={H - P.b} className="stroke-line" />
        {QUADRANTS.map((q) => (
          <text key={q.label} x={q.x ? W - P.r - 6 : P.l + 6} y={q.y ? H - P.b - 8 : P.t + 14} textAnchor={q.x ? 'end' : 'start'} className="fill-faint text-[11px]">{q.label}</text>
        ))}
        {[1, 2, 3, 4, 5].map((v) => <text key={`x${v}`} x={x(v)} y={H - P.b + 16} textAnchor="middle" className="fill-faint font-mono text-[10px]">{v}</text>)}
        {[1, 2, 3, 4, 5].map((v) => <text key={`y${v}`} x={P.l - 10} y={y(v) + 3} textAnchor="end" className="fill-faint font-mono text-[10px]">{v}</text>)}
        <text x={(P.l + W - P.r) / 2} y={H - 6} textAnchor="middle" className="fill-muted text-[11px]">Effort (lower is easier) →</text>
        <text x={12} y={(P.t + H - P.b) / 2} textAnchor="middle" transform={`rotate(-90 12 ${(P.t + H - P.b) / 2})`} className="fill-muted text-[11px]">Impact →</text>
        {placed.map(({ g, cx, cy }) => {
          const isOpen = open === g.id;
          const isSel = selected.has(g.id);
          return (
            <g key={g.id} role="button" tabIndex={0} aria-label={`Gap ${num[g.id]}: ${g.title}. Impact ${g.impact}, effort ${g.effort}.`} aria-pressed={isOpen}
              onClick={() => onPick(g.id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(g.id); } }}
              className="cursor-pointer outline-none [&:focus-visible>circle]:stroke-text">
              <title>{`${num[g.id]}. ${g.title}`}</title>
              <circle cx={cx} cy={cy} r={11} strokeWidth={isOpen ? 2.5 : 1.5} className={`${isSel ? 'fill-accent' : 'fill-raised'} ${isOpen ? 'stroke-text' : 'stroke-accent'}`} />
              <text x={cx} y={cy + 3.5} textAnchor="middle" className={`pointer-events-none font-mono text-[10px] ${isSel ? 'fill-ink' : 'fill-text'}`}>{num[g.id]}</text>
            </g>
          );
        })}
      </svg>
      {pts.length < gaps.length && <p className="mt-1 text-xs text-muted">{gaps.length - pts.length} gap(s) have no impact/effort rating and are only in the table.</p>}
    </figure>
  );
}

export default function GapMap({ a, selected, setSelected, onBlueprint, running }) {
  const gm = a.result.gapMap;
  const [sort, setSort] = useState({ key: 'priority', dir: 'desc' });
  const [open, setOpen] = useState(null);
  const rows = useMemo(() => {
    if (!gm) return [];
    const k = sort.key;
    return [...gm.gaps].sort((x, y) => {
      const d = (y[k] ?? -1) - (x[k] ?? -1);
      return (sort.dir === 'desc' ? d : -d) || x.id.localeCompare(y.id, undefined, { numeric: true });
    });
  }, [gm, sort]);

  const num = useMemo(() => Object.fromEntries([...(gm?.gaps ?? [])].sort((x, y) => (y.priority ?? -1) - (x.priority ?? -1) || x.id.localeCompare(y.id, undefined, { numeric: true })).map((g, i) => [g.id, i + 1])), [gm]);

  if (!gm) return <p className="text-sm text-muted" role="status">{running ? 'Gaps are computed in the last step.' : 'No gap map was produced.'}</p>;
  if (gm.gaps.length === 0) return <p className="text-sm text-muted">No gaps could be derived. That usually means too few repositories were compared; the search coverage on the Overview explains why.</p>;

  const toggle = (id) => setSelected((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const sortBy = (key) => setSort((s) => (s.key === key ? { key, dir: s.dir === 'desc' ? 'asc' : 'desc' } : { key, dir: key === 'effort' ? 'asc' : 'desc' }));
  const ariaSort = (key) => (sort.key === key ? (sort.dir === 'desc' ? 'descending' : 'ascending') : 'none');

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="max-w-2xl text-sm text-muted">
          Gaps come from the comparison, so each one points back to evidence.{' '}
          {gm.enrichment.used ? `Rationale and ratings were written by ${gm.enrichment.provider} and are suggestions.` : 'No model wrote rationale or ratings this time, so the rating columns are empty.'}
        </p>
        <Button variant="primary" onClick={onBlueprint} title="Opens the blueprint tab">
          {selected.size ? `Plan with ${selected.size} selected` : 'Plan with the top gaps'}
        </Button>
      </div>

      <GapChart gaps={gm.gaps} num={num} open={open} selected={selected} onPick={(gid) => { setOpen(gid); requestAnimationFrame(() => document.getElementById(`gap-${gid}`)?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })); }} />

      <div className="relative mt-4 overflow-x-auto">
        <table className="w-full min-w-[44rem] border-collapse text-sm">
          <caption className="sr-only">Innovation gaps, sortable by priority, impact, effort or feasibility</caption>
          <thead>
            <tr className="border-b border-line-strong text-left">
              <th scope="col" className="w-8 py-2"><span className="sr-only">Select</span></th>
              <th scope="col" className="w-8 py-2 font-mono text-xs font-medium text-muted">#</th>
              <th scope="col" className="py-2 pr-3 font-medium">Gap</th>
              {COLS.map(([k, label]) => (
                <th key={k} scope="col" aria-sort={ariaSort(k)} className="px-2 py-2 text-right font-medium">
                  <button type="button" onClick={() => sortBy(k)} className="hover:text-accent">{label}{sort.key === k ? (sort.dir === 'desc' ? ' ↓' : ' ↑') : ''}</button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((g) => {
              const [kindLabel, tone] = KIND[g.kind] ?? [g.kind, 'idle'];
              const isOpen = open === g.id;
              return (
                <Fragment key={g.id}>
                  <tr id={`gap-${g.id}`} className={`border-b border-line align-top ${isOpen ? 'bg-raised/40' : ''}`}>
                    <td className="py-3"><input type="checkbox" className="size-4 accent-[#8aa4ff]" checked={selected.has(g.id)} onChange={() => toggle(g.id)} aria-label={`Include "${g.title}" in the plan`} /></td>
                    <td className="py-3 font-mono text-xs text-muted">{num[g.id]}</td>
                    <td className="py-3 pr-3">
                      <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : g.id)} className="text-left font-medium hover:text-accent">{g.title}</button>
                      <div className="mt-1.5 flex items-center gap-2"><Pill tone={tone}>{kindLabel}</Pill>{!g.enriched && <span className="text-xs text-faint">no model rationale</span>}</div>
                    </td>
                    {COLS.map(([k]) => <td key={k} className="px-2 py-3 text-right font-mono">{g[k] ?? '-'}</td>)}
                  </tr>
                  {isOpen && (
                    <tr className="border-b border-line bg-surface">
                      <td />
                      <td />
                      <td colSpan={5} className="space-y-4 py-4 pr-3">
                        <p className="max-w-[72ch] text-sm leading-relaxed"><InlineMarkdown>{g.description}</InlineMarkdown></p>
                        {g.whyItMatters && <div><p className="text-xs font-medium text-muted">Why it matters</p><p className="max-w-[72ch] text-sm leading-relaxed"><InlineMarkdown>{g.whyItMatters}</InlineMarkdown></p></div>}
                        {g.improvement && <div><p className="text-xs font-medium text-muted">Proposed improvement</p><p className="max-w-[72ch] text-sm leading-relaxed"><InlineMarkdown>{g.improvement}</InlineMarkdown></p></div>}
                        {g.risks?.length > 0 && <div><p className="text-xs font-medium text-muted">Risks</p><ul className="list-disc space-y-1 pl-5 text-sm leading-relaxed marker:text-faint">{g.risks.map((r, i) => <li key={i}><InlineMarkdown>{r}</InlineMarkdown></li>)}</ul></div>}
                        <div>
                          <p className="text-xs font-medium text-muted">Evidence</p>
                          <div className="mt-1.5 space-y-2">
                            {g.basis.flatMap((b, i) => {
                              if (b.type === 'matrix') return [<p key={i} className="text-sm text-muted">Compared and not found in: {b.repos.join(', ')}.</p>];
                              const ev = b.evidence ?? [];
                              return ev.length ? ev.slice(0, 2).map((e, j) => <Quote key={`${i}-${j}`} source={`${b.repo}${b.feature ? ` - ${b.feature}` : ''}`} url={e.url}>{e.quote}</Quote>) : [<p key={i} className="text-sm text-muted">{b.repo}</p>];
                            })}
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      <details className="mt-6">
        <summary className="cursor-pointer text-sm text-muted hover:text-text">How the ratings work</summary>
        <dl className="mt-3 space-y-2 text-sm text-muted">
          {Object.entries(gm.rubric).map(([k, v]) => <div key={k}><dt className="inline font-medium text-text capitalize">{k}: </dt><dd className="inline">{v}</dd></div>)}
        </dl>
      </details>
    </div>
  );
}

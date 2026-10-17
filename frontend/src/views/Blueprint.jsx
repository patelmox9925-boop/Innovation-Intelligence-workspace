import { useState } from 'react';
import { api } from '../api.js';
import { Button, CopyButton, ErrorNote, Pill } from '../components/ui.jsx';
import { InlineMarkdown } from '../components/Markdown.jsx';

const List = ({ items }) => (items?.length ? <ul className="max-w-[72ch] list-disc space-y-1.5 pl-5 text-sm leading-relaxed marker:text-faint">{items.map((x, i) => <li key={i}><InlineMarkdown>{x}</InlineMarkdown></li>)}</ul> : <p className="text-sm text-faint">Not provided.</p>);
const Block = ({ title, children }) => (
  <section className="py-4"><h3 className="text-sm font-semibold">{title}</h3><div className="mt-1.5">{children}</div></section>
);
const Txt = ({ v }) => (v ? <p className="max-w-[72ch] text-sm leading-relaxed"><InlineMarkdown>{v}</InlineMarkdown></p> : <p className="text-sm text-faint">Not provided.</p>);

export default function Blueprint({ a, selected, onUpdated }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const bp = a.blueprint;
  const ready = a.status === 'completed' && a.result?.gapMap;

  const generate = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api(`/api/analyses/${a.id}/blueprint`, { method: 'POST', body: { gapIds: [...selected] } });
      onUpdated(r.blueprint);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-muted">
          A practical plan to make the idea more distinctive, built from the gaps you select on the Innovation gaps tab{selected.size ? ` (${selected.size} selected)` : ' (the four highest-priority gaps if none are selected)'}.
        </p>
        <div className="flex flex-wrap gap-2">
          {bp && <CopyButton label="Copy as Markdown" text={() => fetch(`/api/analyses/${a.id}/export`).then((r) => { if (!r.ok) throw new Error('export failed'); return r.text(); })} />}
          <Button variant="primary" onClick={generate} busy={busy} disabled={!ready} title={ready ? undefined : 'Available when the analysis has finished'}>
            {bp ? 'Regenerate blueprint' : 'Generate blueprint'}
          </Button>
        </div>
      </div>
      {error && <div className="mt-4"><ErrorNote title="Could not generate the blueprint" onRetry={generate} retrying={busy}>{error.message}</ErrorNote></div>}

      {bp ? (
        <div className="mt-6 divide-y divide-line border-y border-line">
          <div className="flex flex-wrap items-center gap-2 py-3">
            <Pill tone={bp.meta?.generated ? 'ok' : 'warn'}>{bp.meta?.generated ? `Written by ${bp.meta.provider}` : 'Template only: no model was available'}</Pill>
            <span className="text-xs text-muted">Based on {bp.basedOnGaps?.length ?? 0} gaps. A starting point to edit, not a verdict.</span>
          </div>
          <Block title="Refined problem"><Txt v={bp.refinedProblem} /></Block>
          <Block title="Target audience"><Txt v={bp.targetAudience} /></Block>
          <Block title="Value proposition"><Txt v={bp.valueProposition} /></Block>
          <Block title="Differentiators"><List items={bp.differentiators} /></Block>
          <Block title="MVP scope"><List items={bp.mvpScope} /></Block>
          <Block title="Architecture"><List items={bp.architecture?.components} />{bp.architecture?.notes && <p className="mt-2 max-w-[72ch] text-sm leading-relaxed text-muted"><InlineMarkdown>{bp.architecture.notes}</InlineMarkdown></p>}</Block>
          <Block title="Data sources"><List items={bp.dataSources} /></Block>
          <Block title="Milestones">
            {bp.milestones?.length ? <ol className="space-y-1.5 text-sm">{bp.milestones.map((m, i) => <li key={i} className="grid grid-cols-[1.5rem_1fr] gap-x-2"><span className="font-mono text-xs text-faint">{i + 1}</span><span><span className="font-medium"><InlineMarkdown>{m.name}</InlineMarkdown></span>{m.deliverable && <span className="text-muted">: <InlineMarkdown>{m.deliverable}</InlineMarkdown></span>}</span></li>)}</ol> : <p className="text-sm text-faint">Not provided.</p>}
          </Block>
          <Block title="Risks"><List items={bp.risks} /></Block>
          <Block title="Success metrics"><List items={bp.successMetrics} /></Block>
          <Block title="Postponed for later"><List items={bp.postponed} /></Block>
        </div>
      ) : (
        <p className="mt-6 text-sm text-muted">{ready ? 'No blueprint yet. Pick gaps first if you want to steer it.' : 'The blueprint becomes available when the analysis finishes.'}</p>
      )}
    </div>
  );
}

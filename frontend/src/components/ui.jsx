import { useId, useState } from 'react';

const TONES = {
  ok: { dot: 'bg-ok', text: 'text-ok', label: 'Working' },
  warn: { dot: 'bg-warn', text: 'text-warn', label: 'Needs attention' },
  bad: { dot: 'bg-bad', text: 'text-bad', label: 'Problem' },
  idle: { dot: 'bg-faint', text: 'text-muted', label: 'Not checked' },
};

/** Color is never the only signal: the dot always travels with text (or an sr-only label). */
export function StatusDot({ tone = 'idle', pulse = false }) {
  const t = TONES[tone] ?? TONES.idle;
  return (
    <span className="inline-flex items-center">
      <span aria-hidden="true" className={`inline-block size-2 rounded-full ${t.dot}`} style={pulse ? { animation: 'pulse-soft 1.6s ease-in-out infinite' } : undefined} />
      <span className="sr-only">{t.label}</span>
    </span>
  );
}

export function Pill({ tone = 'idle', children, title }) {
  const styles = {
    ok: 'border-ok/40 text-ok',
    warn: 'border-warn/40 text-warn',
    bad: 'border-bad/40 text-bad',
    accent: 'border-accent/40 text-accent',
    idle: 'border-line-strong text-muted',
  };
  return (
    <span title={title} className={`inline-flex items-center rounded-control border px-2 py-0.5 text-xs leading-5 ${styles[tone] ?? styles.idle}`}>
      {children}
    </span>
  );
}

export function Button({ children, onClick, busy = false, disabled = false, variant = 'secondary', title, type = 'button' }) {
  const base = 'inline-flex items-center justify-center gap-2 rounded-control px-3 py-1.5 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50';
  const variants = {
    primary: 'bg-accent text-ink hover:bg-[#a3b8ff]',
    secondary: 'border border-line-strong text-text hover:bg-raised',
  };
  return (
    <button type={type} title={title} onClick={onClick} disabled={disabled || busy} aria-busy={busy} className={`${base} ${variants[variant]}`}>
      {busy && <span aria-hidden="true" className="inline-block size-3 animate-spin rounded-full border-2 border-current border-t-transparent" />}
      {children}
    </button>
  );
}

export function Mono({ children, className = '' }) {
  return <span className={`font-mono text-[0.8rem] ${className}`}>{children}</span>;
}

export function Section({ title, note, action, children }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="py-8">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div className="max-w-2xl">
          <h2 id={id} className="text-lg font-semibold tracking-tight">
            {title}
          </h2>
          {note && <p className="mt-1 text-sm text-muted">{note}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

export function ErrorNote({ title, children, onRetry, retrying }) {
  return (
    <div role="alert" className="rounded-panel border border-bad/40 bg-bad/5 p-4">
      <p className="font-medium text-bad">{title}</p>
      <p className="mt-1 text-sm text-muted">{children}</p>
      {onRetry && (
        <div className="mt-3">
          <Button onClick={onRetry} busy={retrying}>
            Try again
          </Button>
        </div>
      )}
    </div>
  );
}

export function timeOf(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function ago(iso) {
  if (!iso) return 'never';
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

export const fmt = (n) => (n == null ? '-' : Number(n).toLocaleString());

const LEVEL_STYLE = {
  high: { cls: 'border-warn/50 text-warn', mark: '●●●', label: 'High' },
  moderate: { cls: 'border-accent/50 text-accent', mark: '●●○', label: 'Moderate' },
  low: { cls: 'border-ok/40 text-ok', mark: '●○○', label: 'Low' },
  unknown: { cls: 'border-dashed border-line-strong text-faint', mark: '○○○', label: 'Unknown' },
};

/** Similarity level. Shape (dots) AND text carry the meaning, never color alone. */
export function LevelPill({ level = 'unknown', prefix, title }) {
  const s = LEVEL_STYLE[level] ?? LEVEL_STYLE.unknown;
  return (
    <span title={title} className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-control border px-2 py-0.5 text-xs leading-5 ${s.cls}`}>
      <span aria-hidden="true" className="font-mono text-[0.6rem] tracking-[-0.1em]">{s.mark}</span>
      {prefix && <span className="text-muted">{prefix}</span>}
      {s.label}
    </span>
  );
}

export function Tabs({ tabs, value, onChange, label }) {
  const onKey = (e) => {
    const i = tabs.findIndex((t) => t.id === value);
    const next = e.key === 'ArrowRight' ? (i + 1) % tabs.length : e.key === 'ArrowLeft' ? (i - 1 + tabs.length) % tabs.length : null;
    if (next != null) {
      e.preventDefault();
      onChange(tabs[next].id);
      document.getElementById(`tab-${tabs[next].id}`)?.focus();
    }
  };
  return (
    <div role="tablist" aria-label={label} onKeyDown={onKey} className="flex gap-1 overflow-x-auto border-b border-line">
      {tabs.map((t) => (
        <button
          key={t.id}
          id={`tab-${t.id}`}
          role="tab"
          type="button"
          aria-selected={value === t.id}
          aria-controls={`panel-${t.id}`}
          tabIndex={value === t.id ? 0 : -1}
          onClick={() => onChange(t.id)}
          className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm transition-colors ${value === t.id ? 'border-accent text-text' : 'border-transparent text-muted hover:text-text'}`}
        >
          {t.label}
          {t.badge != null && <span className="ml-1.5 text-xs text-faint">{t.badge}</span>}
        </button>
      ))}
    </div>
  );
}

export function Quote({ children, source, url }) {
  return (
    <blockquote className="border-l-2 border-line-strong pl-3 text-sm text-muted">
      <span className="text-text">&ldquo;{children}&rdquo;</span>
      {source && (
        <span className="mt-0.5 block text-xs text-faint">
          {url ? <a className="underline decoration-line-strong underline-offset-2 hover:text-text" href={url} target="_blank" rel="noreferrer">{source}</a> : source}
        </span>
      )}
    </blockquote>
  );
}

export const DATA_LABELS = {
  'live-github': { text: 'Live GitHub data', tone: 'ok' },
  demo: { text: 'Demo data (fictional)', tone: 'warn' },
};

const SEGMENTS = { low: 1, moderate: 2, high: 3 };
const SEG_FILL = { low: 'bg-ok', moderate: 'bg-accent', high: 'bg-warn' };
const LEVEL_WORD = { low: 'Low', moderate: 'Moderate', high: 'High', unknown: 'Unknown' };
export const DIMENSIONS = [['problem', 'Problem'], ['targetUsers', 'Users'], ['features', 'Features'], ['technicalApproach', 'Approach'], ['overall', 'Overall']];

/** A 3-segment meter. The number of filled segments AND the word carry the level; color only reinforces it. */
export function LevelMeter({ level = 'unknown', className = '' }) {
  const n = SEGMENTS[level] ?? 0;
  return (
    <span aria-hidden="true" className={`inline-flex gap-0.5 ${className}`}>
      {[1, 2, 3].map((i) => (
        <span key={i} className={`h-1.5 w-4 rounded-full ${i <= n ? SEG_FILL[level] : level === 'unknown' ? 'border border-dashed border-line-strong' : 'bg-line'}`} />
      ))}
    </span>
  );
}

/** Five similarity dimensions at a glance (label, meter, word). Reasons show on hover. */
export function DimStrip({ dimensions, compact = false }) {
  if (!dimensions) return null;
  return (
    <dl className={`grid gap-x-4 gap-y-1.5 ${compact ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-5'}`}>
      {DIMENSIONS.map(([k, label]) => {
        const d = dimensions[k] ?? { level: 'unknown' };
        return (
          <div key={k} title={d.reason || undefined} className={`flex items-center justify-between gap-2 text-xs ${compact ? '' : 'lg:flex-col lg:items-start lg:justify-start'}`}>
            <dt className={k === 'overall' ? 'font-medium text-text' : 'text-muted'}>{label}</dt>
            <dd className="flex items-center gap-2">
              <LevelMeter level={d.level} />
              <span className={d.level === 'unknown' ? 'text-faint' : 'text-text'}>{LEVEL_WORD[d.level] ?? 'Unknown'}</span>
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

/** Placeholder block while a section is still being computed. */
export function Skeleton({ className = '' }) {
  return <span aria-hidden="true" className={`block rounded-control bg-raised ${className}`} style={{ animation: 'pulse-soft 1.6s ease-in-out infinite' }} />;
}

export function CopyButton({ text, label = 'Copy' }) {
  const [state, setState] = useState('idle');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(typeof text === 'function' ? await text() : text);
      setState('done');
    } catch {
      setState('failed');
    }
    setTimeout(() => setState('idle'), 1800);
  };
  return (
    <Button onClick={copy} title="Copy to the clipboard">
      <span aria-live="polite">{state === 'done' ? 'Copied' : state === 'failed' ? 'Copy failed' : label}</span>
    </Button>
  );
}

/** Model usage for one analysis (pipeline calls only; chat and blueprint are billed when used). */
export function TokenLine({ usage }) {
  if (!usage || !usage.calls) return null;
  const total = usage.promptTokens + usage.completionTokens;
  if (total === 0) {
    return <p className="text-xs text-muted">Model usage for this analysis: <span className="font-mono text-text">{usage.calls}</span> calls, no tokens billed ({usage.cached === usage.calls ? 'all answered from cache' : 'simulated or cached answers'}).</p>;
  }
  return (
    <p className="text-xs text-muted">
      Model usage for this analysis: <span className="font-mono text-text">{usage.calls}</span> calls
      {usage.cached ? <> (<span className="font-mono text-text">{usage.cached}</span> answered from cache, free)</> : null}, about{' '}
      <span className="font-mono text-text">{fmt(total)}</span> tokens ({fmt(usage.promptTokens)} in, {fmt(usage.completionTokens)} out
      {usage.reasoningTokens ? `, of which ${fmt(usage.reasoningTokens)} thinking` : ''}).
    </p>
  );
}

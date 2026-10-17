import { useEffect, useState } from 'react';
import { Button, DATA_LABELS, ErrorNote, Pill, Skeleton, Tabs } from '../components/ui.jsx';
import { useAnalysis } from '../lib/useAnalysis.js';
import Overview from '../views/Overview.jsx';
import Candidates from '../views/Candidates.jsx';
import Matrix from '../views/Matrix.jsx';
import EvidenceView from '../views/EvidenceView.jsx';
import GapMap from '../views/GapMap.jsx';
import Blueprint from '../views/Blueprint.jsx';
import Chat from '../views/Chat.jsx';
import Revise from '../views/Revise.jsx';
import { api } from '../api.js';
import { remember } from '../lib/useAnalysis.js';

const STAGE_LABEL = { discovery: 'Search GitHub', ranking: 'Rank by similarity', comparison: 'Compare with evidence', assessment: 'Assess overlap', gaps: 'Find innovation gaps' };
const STAGE_WORD = { done: 'Done', running: 'Working', failed: 'Failed', skipped: 'Skipped', pending: 'Waiting' };

const STEP_MARK = { done: '✓', failed: '✕', skipped: '–' };

function useNow(active) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return undefined;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}
const secs = (ms) => (ms < 60_000 ? `${Math.max(0, Math.round(ms / 1000))}s` : `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`);

/** Horizontal stepper on wide screens, vertical list on phones. State is shown by mark + word, not color alone. */
function Progress({ stages, startedAt, running }) {
  const now = useNow(running);
  const current = stages.find((s) => s.status === 'running') ?? stages.find((s) => s.status === 'failed');
  const doneCount = stages.filter((s) => s.status === 'done' || s.status === 'skipped').length;
  const elapsed = startedAt ? now - new Date(startedAt).getTime() : null;
  return (
    <div className="rounded-panel border border-line bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-medium">{running ? `Step ${Math.min(doneCount + 1, stages.length)} of ${stages.length}: ${STAGE_LABEL[current?.id] ?? 'Finishing'}` : current?.status === 'failed' ? `Stopped at: ${STAGE_LABEL[current.id]}` : 'All steps finished'}</p>
        {elapsed != null && running && <p className="font-mono text-xs text-muted" aria-live="off">{secs(elapsed)} elapsed</p>}
      </div>
      <div className="mt-3 h-1 overflow-hidden rounded-full bg-line" aria-hidden="true">
        <div className="h-full rounded-full bg-accent transition-[width] duration-500" style={{ width: `${Math.round(((doneCount + (running ? 0.5 : 0)) / stages.length) * 100)}%` }} />
      </div>
      <ol className="mt-4 grid gap-3 md:grid-cols-5 md:gap-2">
        {stages.map((s, i) => {
          const active = s.status === 'running';
          const took = s.startedAt && s.finishedAt ? new Date(s.finishedAt) - new Date(s.startedAt) : active && s.startedAt ? now - new Date(s.startedAt).getTime() : null;
          return (
            <li key={s.id} aria-current={active ? 'step' : undefined} className="flex gap-3 md:flex-col md:gap-1.5">
              <span className={`grid size-7 shrink-0 place-items-center rounded-full border font-mono text-xs ${s.status === 'done' ? 'border-ok/60 text-ok' : s.status === 'failed' ? 'border-bad/60 text-bad' : active ? 'border-accent text-accent' : 'border-line-strong text-faint'}`}
                style={active ? { animation: 'pulse-soft 1.6s ease-in-out infinite' } : undefined}>
                {STEP_MARK[s.status] ?? i + 1}
              </span>
              <div className="min-w-0">
                <p className={`text-sm ${s.status === 'pending' ? 'text-muted' : ''}`}>{STAGE_LABEL[s.id] ?? s.id}</p>
                <p className="text-xs text-muted">{STAGE_WORD[s.status]}{took != null && s.status !== 'pending' ? ` · ${secs(took)}` : ''}</p>
                {s.detail && (active || s.status === 'failed' || s.status === 'done') && <p className="mt-0.5 text-xs text-faint">{s.detail}</p>}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function ResultsSkeleton() {
  return (
    <div className="mt-8" role="status" aria-label="Results are being prepared">
      <div className="flex gap-2 border-b border-line pb-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-6 w-24" />)}</div>
      <div className="mt-6 space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-20" />)}</div>
      <p className="mt-4 text-sm text-muted">Results appear here as each step finishes.</p>
    </div>
  );
}

export default function AnalysisPage({ id, navigate }) {
  const { analysis: a, error, reload, setAnalysis } = useAnalysis(id);
  const [tab, setTab] = useState('overview');
  const [focusRepo, setFocusRepo] = useState(null);
  const [selected, setSelected] = useState(() => new Set());

  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState(null);
  const retry = async () => {
    setRetrying(true);
    setRetryError(null);
    try {
      const r = await api('/api/analyses', { method: 'POST', body: { project: a.project, options: a.options } });
      remember({ id: r.analysisId, name: a.project?.name || 'Idea', at: new Date().toISOString() });
      navigate(`/analysis/${r.analysisId}`);
    } catch (e) {
      setRetryError(e);
    } finally {
      setRetrying(false);
    }
  };

  useEffect(() => { setTab('overview'); setFocusRepo(null); setSelected(new Set()); }, [id]);

  if (!a && error) {
    return (
      <div className="py-10">
        <ErrorNote title={error.status === 404 ? 'Analysis not found' : 'Could not load this analysis'} onRetry={error.status === 404 ? undefined : reload}>
          {error.status === 404 ? 'It may have been created with a different database. Start a new analysis.' : error.message}
        </ErrorNote>
        <div className="mt-4"><Button onClick={() => navigate('/')}>New analysis</Button></div>
      </div>
    );
  }
  if (!a) return <p className="py-10 text-muted" role="status">Loading analysis...</p>;

  const r = a.result ?? {};
  const label = DATA_LABELS[r.dataLabel] ?? { text: 'Data source unknown', tone: 'idle' };
  const running = a.status === 'running';
  const compared = (r.candidates ?? []).filter((c) => c.comparison);
  const showResults = r.candidates?.length > 0;

  const openEvidence = (fullName) => { setFocusRepo(fullName); setTab('evidence'); };
  const tabs = [
    { id: 'overview', label: 'Overview' },
    { id: 'projects', label: 'Similar projects', badge: r.candidates?.length },
    { id: 'matrix', label: 'Feature overlap', badge: compared.length ? compared.length : undefined },
    { id: 'evidence', label: 'Evidence' },
    { id: 'gaps', label: 'Innovation gaps', badge: r.gapMap?.gaps?.length },
    { id: 'blueprint', label: 'Blueprint' },
    { id: 'chat', label: 'Ask and refine' },
    { id: 'revise', label: 'Revise idea' },
  ];

  return (
    <div className="py-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm text-muted"><a href="#/" className="hover:text-text">New analysis</a> / Results</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">{a.project?.name || 'Untitled idea'}</h1>
          {a.revisionOf && <p className="mt-1 text-sm text-muted">Revision of <a className="text-accent underline underline-offset-2" href={`#/analysis/${a.revisionOf}`}>an earlier analysis</a></p>}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Pill tone={label.tone}>{label.text}</Pill>
            <Pill tone={running ? 'warn' : a.status === 'completed' ? 'ok' : 'bad'}>{running ? 'Running' : a.status === 'completed' ? 'Finished' : 'Stopped with an error'}</Pill>
          </div>
        </div>
        <div className="flex gap-2">
          <a className="inline-flex items-center rounded-control border border-line-strong px-3 py-1.5 text-sm hover:bg-raised" href={`/api/analyses/${a.id}/export`}>Export Markdown</a>
          <a className="inline-flex items-center rounded-control border border-line-strong px-3 py-1.5 text-sm hover:bg-raised" href={`/api/analyses/${a.id}/export?format=json`}>Export JSON</a>
        </div>
      </div>

      {error && <div className="mt-4"><ErrorNote title="Connection to the backend was lost" onRetry={reload}>{error.message} Showing the last data received.</ErrorNote></div>}

      {a.status === 'failed' && a.error && (
        <div className="mt-6">
          <ErrorNote title={a.error.code?.startsWith('github_rate') ? 'GitHub rate limit reached' : 'The analysis stopped'}>
            {a.error.message}
            {a.error.resetAt && ` The limit resets around ${new Date(a.error.resetAt).toLocaleTimeString()}.`}
            {' '}Whatever finished is kept below. Running it again reuses cached results, so it costs little.
          </ErrorNote>
          {retryError && <p role="alert" className="mt-2 text-sm text-bad">{retryError.message}</p>}
          <div className="mt-3 flex gap-2"><Button variant="primary" onClick={retry} busy={retrying}>Run again</Button><Button onClick={() => navigate('/')}>Back to the form</Button></div>
        </div>
      )}

      {(running || a.status === 'failed') && (
        <section className="mt-6" aria-label="Progress">
          <Progress stages={a.stages} startedAt={a.createdAt} running={running} />
        </section>
      )}

      {showResults && (
        <div className="mt-8">
          <Tabs tabs={tabs} value={tab} onChange={setTab} label="Analysis sections" />
          <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} tabIndex={0} className="pt-6">
            {tab === 'overview' && <Overview a={a} onEvidence={openEvidence} onTab={setTab} />}
            {tab === 'projects' && <Candidates a={a} onEvidence={openEvidence} />}
            {tab === 'matrix' && <Matrix a={a} onEvidence={openEvidence} />}
            {tab === 'evidence' && <EvidenceView a={a} focus={focusRepo} setFocus={setFocusRepo} />}
            {tab === 'gaps' && <GapMap a={a} selected={selected} setSelected={setSelected} onBlueprint={() => setTab('blueprint')} running={running} />}
            {tab === 'chat' && <Chat a={a} />}
            {tab === 'revise' && <Revise a={a} navigate={navigate} />}
            {tab === 'blueprint' && <Blueprint a={a} selected={selected} onUpdated={(bp) => setAnalysis((x) => ({ ...x, blueprint: bp }))} />}
          </div>
        </div>
      )}
      {!showResults && running && <ResultsSkeleton />}
    </div>
  );
}

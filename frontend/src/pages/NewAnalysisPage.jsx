import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Button, ErrorNote, ago } from '../components/ui.jsx';
import { recents, remember } from '../lib/useAnalysis.js';
import { Field, IdeaFields, formToProject, inputCls, lines } from '../components/IdeaForm.jsx';

const EXAMPLE = {
  name: 'CropGuard',
  description: 'A mobile-friendly tool that detects crop diseases from leaf photos and recommends local treatments for farmers.',
  problem: 'Smallholder farmers often identify plant diseases too late, losing yield.',
  targetUsers: 'Smallholder farmers and agricultural extension workers',
  features: 'Leaf image disease classification\nWeather based risk alerts\nOffline mode for low connectivity\nLocal treatment recommendations',
  techStack: 'python, react',
  repoUrl: '',
};
const EMPTY = { name: '', description: '', problem: '', targetUsers: '', features: '', techStack: '', repoUrl: '' };
const DRAFT_KEY = 'iiw.draft';

export default function NewAnalysisPage({ navigate, mode }) {
  const [form, setForm] = useState(() => {
    try { return { ...EMPTY, ...JSON.parse(localStorage.getItem(DRAFT_KEY) || '{}') }; } catch { return EMPTY; }
  });
  const [options, setOptions] = useState({ compareTop: 3, useLlm: true });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify(form)); } catch { /* draft saving is a convenience */ }
  }, [form]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const text = [form.name, form.description, form.problem, ...lines(form.features)].join(' ').trim();
  const tooShort = text.length < 20;

  const submit = async (e) => {
    e.preventDefault();
    setTouched(true);
    if (tooShort) return;
    setBusy(true);
    setError(null);
    try {
      const project = formToProject(form);
      const r = await api('/api/analyses', { method: 'POST', body: { project, options: { compareTop: Number(options.compareTop), useLlm: options.useLlm } } });
      remember({ id: r.analysisId, name: form.name.trim() || text.slice(0, 40), at: new Date().toISOString() });
      navigate(`/analysis/${r.analysisId}`);
    } catch (err) {
      setError(err); // the form keeps everything the user typed
    } finally {
      setBusy(false);
    }
  };

  const past = recents();

  return (
    <div className="grid gap-10 py-10 lg:grid-cols-[minmax(0,1fr)_18rem]">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Check an idea against what already exists</h1>
        <p className="mt-2 max-w-2xl text-muted">
          Describe your project. The workspace searches GitHub for similar work, compares it with your idea using the evidence it finds, and shows where you could stand apart. It tells you what it searched, not that your idea is unique.
        </p>
        {mode === 'demo' && <p className="mt-3 text-sm text-warn">Demo mode: the search and the models are simulated with fictional data.</p>}

        <form onSubmit={submit} noValidate className="mt-8 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold">Your idea</h2>
            <div className="flex gap-2">
              <Button onClick={() => setForm(EXAMPLE)}>Load example</Button>
              <Button onClick={() => { setForm(EMPTY); setTouched(false); }} disabled={!text && !form.techStack}>Clear</Button>
            </div>
          </div>

          <IdeaFields form={form} set={set} />

          {touched && tooShort && (
            <p role="alert" className="text-sm text-bad">Add a little more detail: at least 20 characters across the name, description, problem or features.</p>
          )}

          <fieldset className="rounded-panel border border-line p-4">
            <legend className="px-1 text-sm font-medium">Analysis options</legend>
            <div className="flex flex-wrap items-center gap-x-8 gap-y-3">
              <label className="flex items-center gap-2 text-sm">
                Compare the closest
                <select className={`${inputCls} !w-auto`} value={options.compareTop} onChange={(e) => setOptions((o) => ({ ...o, compareTop: e.target.value }))}>
                  {[3, 5, 8].map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
                projects in depth
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="size-4 accent-[#8aa4ff]" checked={options.useLlm} onChange={(e) => setOptions((o) => ({ ...o, useLlm: e.target.checked }))} />
                Use language models for the comparison
              </label>
            </div>
            <p className="mt-2 text-xs text-muted">With 3, up to 2 more are added automatically when ranking finds them highly similar. Without language models you get a retrieval ranking only, with no verified claims. More projects use more of your free-tier quota.</p>
          </fieldset>

          {error && (
            <ErrorNote title={error.code === 'busy' ? 'Another analysis is still running' : 'Could not start the analysis'}>
              {error.message} Your input is still here.
            </ErrorNote>
          )}

          <div className="flex items-center gap-3">
            <Button variant="primary" type="submit" busy={busy}>Analyze idea</Button>
            <span className="text-xs text-muted">Usually takes one to three minutes. You can leave this page; the analysis keeps running.</span>
          </div>
        </form>
      </div>

      <aside className="lg:pt-24">
        <h2 className="text-sm font-semibold">How it works</h2>
        <ol className="mt-3 space-y-3 text-sm">
          {[
            ['Search', 'GitHub is searched with several phrasings of your idea.'],
            ['Compare', 'The closest projects are compared with your features. Every claim must quote the README.'],
            ['Stand apart', 'You get a verdict, an overlap matrix, ranked innovation gaps and a plan.'],
          ].map(([t, d], i) => (
            <li key={t} className="flex gap-3">
              <span className="grid size-6 shrink-0 place-items-center rounded-full border border-accent/60 font-mono text-xs text-accent">{i + 1}</span>
              <span><span className="font-medium">{t}.</span> <span className="text-muted">{d}</span></span>
            </li>
          ))}
        </ol>
        <h2 className="mt-8 text-sm font-semibold">Recent analyses</h2>
        {past.length === 0 ? (
          <p className="mt-2 text-sm text-muted">Nothing yet. Finished analyses are listed here so you can reopen them.</p>
        ) : (
          <ul className="mt-2 divide-y divide-line border-y border-line">
            {past.map((p) => (
              <li key={p.id}>
                <a href={`#/analysis/${p.id}`} className="block py-2.5 text-sm hover:text-accent">
                  <span className="block truncate">{p.name}</span>
                  <span className="text-xs text-muted">{ago(p.at)}</span>
                </a>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-8 text-xs text-muted">
          <p className="font-medium text-text">How to read the results</p>
          <p className="mt-1">Similarity is shown as low, moderate or high with the quote that supports it. If a claim has no verifiable quote it is shown as unknown instead.</p>
        </div>
      </aside>
    </div>
  );
}

import { useState } from 'react';
import { api } from '../api.js';
import { Button, ErrorNote } from '../components/ui.jsx';
import { IdeaFields, formToProject, lines, projectToForm } from '../components/IdeaForm.jsx';
import { remember } from '../lib/useAnalysis.js';

export default function Revise({ a, navigate }) {
  const [form, setForm] = useState(() => projectToForm(a.project ?? {}));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const text = [form.name, form.description, form.problem, ...lines(form.features)].join(' ').trim();
  const changed = JSON.stringify(formToProject(form)) !== JSON.stringify(formToProject(projectToForm(a.project ?? {})));
  const done = a.status !== 'running';

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api(`/api/analyses/${a.id}/revise`, { method: 'POST', body: { project: formToProject(form) } });
      remember({ id: r.analysisId, name: `${form.name.trim() || 'Idea'} (revised)`, at: new Date().toISOString() });
      navigate(`/analysis/${r.analysisId}`);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="max-w-3xl space-y-5">
      <p className="text-sm text-muted">Edit the idea to apply a gap or a suggestion from the chat, then run the comparison again. This saves a new version and keeps the current one. Searches and answers that did not change come from cache, so it costs little quota.</p>
      <IdeaFields form={form} set={set} idp="rev-" />
      {error && <ErrorNote title="Could not start the revised analysis">{error.message} Your edits are still here.</ErrorNote>}
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" type="submit" busy={busy} disabled={!done || !changed || text.length < 20}>Re-run with this revision</Button>
        {!changed && <span className="text-xs text-muted">Change something first.</span>}
        {!done && <span className="text-xs text-muted">Wait for the current analysis to finish.</span>}
      </div>
    </form>
  );
}

export const lines = (s) => s.split(/\r?\n|;/).map((x) => x.trim()).filter(Boolean);
export const csv = (s) => s.split(/[\n,;]/).map((x) => x.trim()).filter(Boolean);
export const inputCls = 'w-full rounded-control border border-line-strong bg-surface px-3 py-2 text-sm text-text placeholder:text-faint focus:border-accent';

export function Field({ id, label, hint, error, children }) {
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium">{label}</label>
      {hint && <p id={`${id}-hint`} className="mt-0.5 text-xs text-muted">{hint}</p>}
      <div className="mt-1.5">{children}</div>
      {error && <p role="alert" className="mt-1 text-xs text-bad">{error}</p>}
    </div>
  );
}

export function formToProject(form) {
  return {
    name: form.name.trim() || undefined, description: form.description.trim() || undefined, problem: form.problem.trim() || undefined,
    targetUsers: form.targetUsers.trim() || undefined, features: lines(form.features), techStack: csv(form.techStack), repoUrl: form.repoUrl.trim() || undefined,
  };
}

export function projectToForm(p = {}) {
  return {
    name: p.name ?? '', description: p.description ?? '', problem: p.problem ?? '', targetUsers: p.targetUsers ?? '',
    features: (p.features ?? []).join('\n'), techStack: (p.techStack ?? []).join(', '), repoUrl: p.repoUrl ?? '',
  };
}

/** The idea fields, shared by the new-analysis form and the revise tab. `idp` keeps element ids unique per form. */
export function IdeaFields({ form, set, idp = '' }) {
  const i = (n) => `${idp}${n}`;
  return (
    <>
      <Field id={i('name')} label="Project name" hint="Optional. It is not used in searches.">
        <input id={i('name')} className={inputCls} value={form.name} onChange={set('name')} maxLength={200} autoComplete="off" />
      </Field>
      <Field id={i('description')} label="What does it do?" hint="Two or three sentences are plenty.">
        <textarea id={i('description')} className={inputCls} rows={3} value={form.description} onChange={set('description')} maxLength={8000} />
      </Field>
      <Field id={i('problem')} label="What problem does it solve?">
        <textarea id={i('problem')} className={inputCls} rows={2} value={form.problem} onChange={set('problem')} maxLength={3000} />
      </Field>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field id={i('targetUsers')} label="Who is it for?" hint="Optional.">
          <input id={i('targetUsers')} className={inputCls} value={form.targetUsers} onChange={set('targetUsers')} maxLength={1000} autoComplete="off" />
        </Field>
        <Field id={i('techStack')} label="Tech stack" hint="Comma separated. Optional.">
          <input id={i('techStack')} className={inputCls} value={form.techStack} onChange={set('techStack')} autoComplete="off" />
        </Field>
      </div>
      <Field id={i('features')} label="Key features" hint="One per line. Each one is checked against every similar project, so specific features give a sharper comparison.">
        <textarea id={i('features')} className={inputCls} rows={5} value={form.features} onChange={set('features')} aria-describedby={i('features-hint')} />
      </Field>
      <Field id={i('repoUrl')} label="Your GitHub repository" hint="Optional. Only its description and README are read; nothing is cloned or run. It is excluded from the results.">
        <input id={i('repoUrl')} className={inputCls} value={form.repoUrl} onChange={set('repoUrl')} placeholder="https://github.com/you/your-project" autoComplete="off" />
      </Field>
    </>
  );
}

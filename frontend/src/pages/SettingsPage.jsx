import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { Button, ErrorNote, Mono, Pill, Section, StatusDot, ago, fmt, timeOf } from '../components/ui.jsx';

const POLL_MS = 15_000;

const REASONS = {
  no_api_key: 'No API key in .env',
  disabled: 'Turned off in .env',
  paid_fallback_not_allowed: 'Paid, and paid fallback is off',
  excluded_for_independent_check: 'Skipped so a second opinion is independent',
  no_model_configured: 'No model configured',
  unknown_provider: 'Unknown provider',
};

const TASK_TITLES = {
  query_planning: 'Query planning',
  repo_comparison: 'Repository comparison',
  final_report: 'Final report',
  chat: 'Interactive chat',
  validation: 'Validation and critique',
  ping: 'Connection test',
};

export default function SettingsPage() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState(null);
  const inFlight = useRef(null);

  const load = useCallback(async () => {
    inFlight.current?.abort();
    const ctrl = new AbortController();
    inFlight.current = ctrl;
    try {
      const d = await api('/api/settings', { signal: ctrl.signal });
      setData(d);
      setError(null);
      setUpdatedAt(new Date());
    } catch (e) {
      if (e?.name !== 'AbortError') setError(e);
    } finally {
      if (inFlight.current === ctrl) setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, POLL_MS);
    return () => {
      clearInterval(t);
      inFlight.current?.abort();
    };
  }, [load]);

  if (loading && !data) return <p className="py-16 text-muted">Reading service status…</p>;

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3 pt-10">
        <div className="max-w-2xl">
          <h1 className="text-3xl font-semibold tracking-tight">Settings and service health</h1>
          <p className="mt-2 text-muted">See which services are running, which language models handle each task, and how much of your GitHub and provider quota is in use. API keys stay on the server and are never shown here.</p>
        </div>
        <div className="flex items-center gap-3 text-sm text-muted">
          {updatedAt && <span>Updated {timeOf(updatedAt.toISOString())}</span>}
          <Button onClick={load}>Refresh</Button>
        </div>
      </div>

      {error && (
        <div className="mt-6">
          <ErrorNote title={error.code === 'backend_unreachable' ? 'The backend is not running' : 'Could not load settings'} onRetry={load}>
            {error.message}
          </ErrorNote>
        </div>
      )}

      {data && (
        <>
          <ServiceStrip data={data} />
          <Providers data={data} reload={load} />
          <Routing llm={data.llm} />
          <GitHubPanel github={data.github} reload={load} />
          <TokenUsage rows={data.usage?.byTask ?? []} />
          <Recent rows={data.recentRequests} />
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------

function githubState(g) {
  if (g.blockedUntil) return { tone: 'warn', label: `Rate limited until ${timeOf(g.blockedUntil)}` };
  if (g.lastError?.kind === 'auth') return { tone: 'bad', label: 'Token rejected by GitHub' };
  if (g.lastError) return { tone: 'warn', label: `Last request failed (${g.lastError.kind})` };
  if (g.requests.network > 0) return { tone: 'ok', label: 'Responding' };
  return { tone: 'idle', label: 'No request made yet' };
}

function ServiceStrip({ data }) {
  const usable = data.llm.providers.filter((p) => p.configured && p.enabled);
  const working = usable.filter((p) => p.health.status === 'ok').length;
  const gh = githubState(data.github);
  const items = [
    { name: 'Backend', tone: 'ok', detail: `Running, v${data.app.version}` },
    data.aiService.ok
      ? { name: 'AI service', tone: 'ok', detail: `Running, ${data.aiService.latencyMs} ms` }
      : { name: 'AI service', tone: 'bad', detail: data.aiService.detail },
    { name: 'GitHub', tone: gh.tone, detail: gh.label, extra: data.github.tokenConfigured ? 'Token in use' : 'No token: 60 requests per hour' },
    usable.length === 0
      ? { name: 'Language models', tone: 'bad', detail: 'No provider has a key yet. Add keys to .env.' }
      : { name: 'Language models', tone: working > 0 ? 'ok' : 'idle', detail: `${usable.length} ready to use, ${working} confirmed working`, extra: working === 0 ? 'Use Test on a provider below to confirm.' : null },
  ];
  return (
    <ul className="mt-8 grid gap-px overflow-hidden rounded-panel border border-line bg-line sm:grid-cols-2 lg:grid-cols-4">
      {items.map((s) => (
        <li key={s.name} className="bg-surface p-4">
          <div className="flex items-center gap-2 font-medium">
            <StatusDot tone={s.tone} />
            {s.name}
          </div>
          <p className="mt-1 text-sm text-muted">{s.detail}</p>
          {s.extra && <p className="mt-1 text-xs text-faint">{s.extra}</p>}
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------------------------------------

function limitLines(l) {
  const out = [];
  if (l.rpm) out.push(`${fmt(l.rpm)} requests per minute`);
  if (l.tpm) out.push(`${fmt(l.tpm)} tokens per minute`);
  if (l.rpd) out.push(`${fmt(l.rpd)} requests per day`);
  return out;
}

function Providers({ data, reload }) {
  const [tests, setTests] = useState({});

  async function test(id) {
    setTests((t) => ({ ...t, [id]: { busy: true } }));
    try {
      const r = await api('/api/settings/test-provider', { method: 'POST', body: { provider: id, tier: 'fast' } });
      setTests((t) => ({ ...t, [id]: r }));
    } catch (e) {
      setTests((t) => ({ ...t, [id]: { ok: false, errorKind: e.code ?? 'error', message: e.message } }));
    }
    reload();
  }

  return (
    <Section title="Language model providers" note="Each provider has a fast model for routine work and a strong model for hard comparisons. Testing sends one tiny request and uses a negligible amount of quota.">
      <div className="relative overflow-x-auto rounded-panel border border-line">
        <table className="w-full min-w-[860px] border-collapse text-left text-sm">
          <thead className="bg-surface text-muted">
            <tr>
              <th className="px-4 py-3 font-medium">Provider</th>
              <th className="px-4 py-3 font-medium">Models</th>
              <th className="px-4 py-3 font-medium">Limits we stay under</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3 font-medium">Last 24 hours</th>
              <th className="px-4 py-3 font-medium">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {data.llm.providers.map((p) => {
              const t = tests[p.id];
              const lines = limitLines(p.limits);
              const ready = p.configured && p.enabled;
              return (
                <tr key={p.id} className="border-t border-line align-top">
                  <td className="px-4 py-4">
                    <div className="font-medium">{p.label}</div>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      <Pill tone={p.configured ? 'ok' : 'warn'}>{p.configured ? 'Key set' : 'No key'}</Pill>
                      {p.paid && <Pill tone="warn" title="Pay-as-you-go. Never used unless you turn it on.">Paid</Pill>}
                      {!p.enabled && <Pill tone="idle">Turned off</Pill>}
                    </div>
                  </td>
                  <td className="px-4 py-4">
                    <div className="space-y-1">
                      <div><span className="text-muted">Fast </span><Mono>{p.models.fast}</Mono></div>
                      <div><span className="text-muted">Strong </span><Mono>{p.models.strong}</Mono></div>
                    </div>
                  </td>
                  <td className="px-4 py-4 text-muted">
                    {lines.length ? lines.map((l) => <div key={l}>{l}</div>) : <span title="Set GEMINI_RPM, GEMINI_TPM and GEMINI_RPD in .env to match your project's real limits">Not published. Set in .env</span>}
                  </td>
                  <td className="px-4 py-4">
                    <ProviderStatus p={p} />
                    {t && !t.busy && (
                      <p className={`mt-2 max-w-xs text-xs ${t.ok ? 'text-ok' : 'text-bad'}`} role="status">
                        {t.ok ? `Replied in ${t.latencyMs} ms.` : `Test failed (${t.errorKind}): ${t.message}`}
                      </p>
                    )}
                  </td>
                  <td className="px-4 py-4 text-muted">
                    <div>{fmt(p.requestsLast24h)} requests</div>
                    {p.localWindow.requestsLastMinute > 0 && <div className="text-xs text-faint">{p.localWindow.requestsLastMinute} in the last minute</div>}
                  </td>
                  <td className="px-4 py-4 text-right">
                    <Button onClick={() => test(p.id)} busy={t?.busy} disabled={!ready} title={ready ? 'Send one tiny test request' : p.configured ? 'Turned off in .env' : 'Add a key to .env first'}>
                      Test
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-3 max-w-3xl text-xs text-faint">
        Limits for Groq come from its published free-tier table; Gemini does not publish free-tier numbers, so set your own in .env. Provider limits change, so treat these as a guard rail, not a guarantee. Verified against the providers' documentation on {data.llm.policy.verifiedOn}.
      </p>
    </Section>
  );
}

function ProviderStatus({ p }) {
  if (!p.configured) return <span className="flex items-center gap-2 text-muted"><StatusDot tone="idle" />Waiting for a key</span>;
  if (!p.enabled) return <span className="flex items-center gap-2 text-muted"><StatusDot tone="idle" />Off by default (costs money)</span>;
  if (p.breaker.state === 'open') {
    return (
      <span className="flex items-start gap-2 text-warn">
        <span className="mt-1.5"><StatusDot tone="warn" /></span>
        <span>
          Paused until {timeOf(p.breaker.openUntil)}
          <span className="block text-xs text-muted">after {p.breaker.lastError?.kind ?? 'repeated'} errors</span>
        </span>
      </span>
    );
  }
  if (p.health.status === 'ok') return <span className="flex items-center gap-2 text-ok"><StatusDot tone="ok" />Working, {ago(p.health.lastOkAt)}</span>;
  if (p.health.status === 'failing') return <span className="flex items-center gap-2 text-bad"><StatusDot tone="bad" />Last call failed ({p.health.lastError.kind})</span>;
  return <span className="flex items-center gap-2 text-muted"><StatusDot tone="idle" />Not tested yet</span>;
}

// ---------------------------------------------------------------------------------------------

/**
 * Each task is a fallback chain. Solid outline = will be tried (in this order); dashed = skipped, with the reason.
 * The order is a real sequence, so it is numbered.
 */
function Routing({ llm }) {
  const order = ['query_planning', 'repo_comparison', 'final_report', 'chat', 'validation'];
  const tasks = order.map((n) => llm.tasks.find((t) => t.name === n)).filter(Boolean);
  const labelOf = Object.fromEntries(llm.providers.map((p) => [p.id, p.label]));
  return (
    <Section title="Routing rules" note="Every request goes to one provider. If it fails, times out or hits a rate limit, the next one in the chain is tried. A paid provider is never used silently.">
      <ul className="divide-y divide-line rounded-panel border border-line">
        {tasks.map((t) => {
          const eligible = t.route.filter((r) => r.eligible);
          return (
            <li key={t.name} className="p-4 sm:p-5">
              <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
                <h3 className="font-medium">{TASK_TITLES[t.name] ?? t.name}</h3>
                <p className="text-xs text-faint">
                  Up to {fmt(t.maxInputTokens)} tokens in, {fmt(t.maxOutputTokens)} out, {fmt(t.dailyRequestBudget)} requests a day.{t.reasoningEffort ? ` Thinking effort: ${t.reasoningEffort}.` : ''}{' '}
                  {t.cacheTtlHours > 0 ? `Identical requests are reused for ${t.cacheTtlHours >= 48 ? `${Math.round(t.cacheTtlHours / 24)} days` : `${t.cacheTtlHours} hours`}.` : 'Never reused from cache.'}
                </p>
              </div>
              <p className="mt-1 text-sm text-muted">{t.description}</p>
              <ol className="mt-4 flex flex-col items-start sm:flex-row sm:flex-wrap sm:items-stretch sm:gap-y-3">
                {t.route.map((r, i) => {
                  const rank = r.eligible ? eligible.indexOf(r) + 1 : null;
                  const solid = r.eligible && t.route[i - 1]?.eligible;
                  return (
                    <li key={`${r.provider}-${r.tier}`} className="flex flex-col items-start sm:flex-row sm:items-center">
                      {i > 0 && <span aria-hidden="true" className={`ml-6 h-4 w-px sm:ml-0 sm:h-px sm:w-10 ${solid ? 'bg-accent/60' : 'border-l border-dashed border-line-strong sm:border-l-0 sm:border-t'}`} />}
                      <div className={`rounded-control border px-3 py-2 ${r.eligible ? 'border-accent/60 bg-accent-soft' : 'border-dashed border-line-strong text-muted'}`}>
                        <div className="flex items-baseline gap-2 text-sm font-medium">
                          {rank ? <span className="text-accent">{rank === 1 ? 'First' : rank === 2 ? 'Then' : 'Last'}</span> : <span className="text-faint">Skipped</span>}
                          <span>{labelOf[r.provider] ?? r.provider}</span>
                        </div>
                        <Mono className="block text-muted">{r.model}</Mono>
                        {!r.eligible && <div className="mt-1 text-xs text-faint">{REASONS[r.reason] ?? r.reason}</div>}
                      </div>
                    </li>
                  );
                })}
              </ol>
              {eligible.length === 0 && <p className="mt-3 text-sm text-warn">No provider can handle this task right now. Add a key to .env.</p>}
              {t.name === 'validation' && <p className="mt-3 text-xs text-faint">Only runs when a second opinion is justified, and it avoids the provider that produced the original conclusion. Agreement between models is not treated as proof.</p>}
            </li>
          );
        })}
      </ul>
      <ul className="mt-3 max-w-3xl space-y-1 text-xs text-faint">
        {llm.policy.notes.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
    </Section>
  );
}

// ---------------------------------------------------------------------------------------------

function GitHubPanel({ github, reload }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const res = github.resources ?? {};
  const names = Object.keys(res).filter((n) => ['core', 'search'].includes(n));
  const saved = github.requests.cache + github.requests.revalidated + github.requests.staleServed;
  const total = github.requests.network + saved;

  async function check() {
    setBusy(true);
    setResult(null);
    try {
      const r = await api('/api/settings/github/refresh', { method: 'POST', body: {} });
      setResult({ ok: true, text: r.note });
    } catch (e) {
      setResult({ ok: false, text: e.message });
    } finally {
      setBusy(false);
      reload();
    }
  }

  return (
    <Section
      title="GitHub usage"
      note={github.tokenConfigured ? 'Your token allows 5,000 normal requests per hour and 30 searches per minute. Repeated searches are answered from the local cache.' : 'No token is set, so GitHub allows only 60 requests per hour and 10 searches per minute. Add WORKSPACE_GITHUB_TOKEN to .env.'}
      action={
        <div className="flex items-center gap-3">
          <span className="text-xs text-faint">Uses 1 GitHub request</span>
          <Button onClick={check} busy={busy}>
            Check limits now
          </Button>
        </div>
      }
    >
      {result && (
        <p role="status" className={`mb-4 text-sm ${result.ok ? 'text-ok' : 'text-bad'}`}>
          {result.text}
        </p>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-panel border border-line p-4">
          <h3 className="font-medium">Remaining quota</h3>
          {names.length === 0 ? (
            <p className="mt-2 text-sm text-muted">Nothing observed yet. Quota is read from GitHub's response headers during real requests, so it costs nothing to track. Run a search or press “Check limits now”.</p>
          ) : (
            <ul className="mt-3 space-y-4">
              {names.map((n) => {
                const r = res[n];
                const pct = r.limit ? Math.max(0, Math.min(100, (r.remaining / r.limit) * 100)) : 0;
                return (
                  <li key={n}>
                    <div className="flex justify-between text-sm">
                      <span>{n === 'core' ? 'Repository and README requests' : 'Searches'}</span>
                      <span className="text-muted">
                        {fmt(r.remaining)} of {fmt(r.limit)} left
                      </span>
                    </div>
                    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-line" role="img" aria-label={`${Math.round(pct)} percent remaining`}>
                      <div className={`h-full ${pct < 15 ? 'bg-warn' : 'bg-accent'}`} style={{ width: `${pct}%` }} />
                    </div>
                    {r.limit === 0 && <p className="mt-1 text-xs text-warn">GitHub reports a limit of 0 for this connection, so requests are being refused. Add a token in .env or try from another network.</p>}
                    {r.resetsAt && <p className="mt-1 text-xs text-faint">Resets at {timeOf(r.resetsAt)}</p>}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <div className="rounded-panel border border-line p-4">
          <h3 className="font-medium">Requests since the backend started</h3>
          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
            <Stat label="Sent to GitHub" value={github.requests.network} />
            <Stat label="Answered from cache" value={github.requests.cache} hint="No GitHub request used" />
            <Stat label="Confirmed unchanged" value={github.requests.revalidated} hint={github.tokenConfigured ? 'Free with a token' : 'Costs a request without a token'} />
            <Stat label="Old copy used (rate limited)" value={github.requests.staleServed} />
          </dl>
          {total > 0 && <p className="mt-3 text-xs text-faint">{Math.round((saved / total) * 100)}% of lookups did not need a fresh GitHub request.</p>}
          {github.cache.byKind.length > 0 && <p className="mt-1 text-xs text-faint">Stored locally: {github.cache.byKind.map((k) => `${k.entries} ${k.kind.replace('github:', '')}`).join(', ')}.</p>}
        </div>
      </div>
    </Section>
  );
}

function Stat({ label, value, hint }) {
  return (
    <div>
      <dt className="text-muted">{label}</dt>
      <dd className="text-xl font-semibold tabular-nums">{fmt(value)}</dd>
      {hint && <p className="text-xs text-faint">{hint}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------

/** Tokens per task in the last 24 h. Bar length = tokens; the numbers are always printed next to it. */
function TokenUsage({ rows }) {
  const llmRows = rows.filter((r) => r.task && r.task !== 'ping');
  const max = Math.max(1, ...llmRows.map((r) => r.promptTokens + r.completionTokens));
  const total = llmRows.reduce((n, r) => n + r.promptTokens + r.completionTokens, 0);
  const cached = llmRows.reduce((n, r) => n + (r.cached ?? 0), 0);
  return (
    <Section title="Token use by task (last 24 hours)" note={`Where the model budget goes. ${fmt(total)} tokens billed in total; ${fmt(cached)} requests were answered from cache for free. Thinking tokens are part of "out".`}>
      {llmRows.length === 0 ? (
        <p className="rounded-panel border border-dashed border-line-strong p-6 text-sm text-muted">No model requests yet. Run an analysis and the breakdown appears here.</p>
      ) : (
        <ul className="space-y-3 rounded-panel border border-line p-4 sm:p-5">
          {llmRows.map((r) => {
            const sum = r.promptTokens + r.completionTokens;
            return (
              <li key={r.task} className="grid gap-1 sm:grid-cols-[11rem_1fr_auto] sm:items-center sm:gap-4">
                <span className="text-sm">{TASK_TITLES[r.task] ?? r.task}</span>
                <span aria-hidden="true" className="flex h-2.5 overflow-hidden rounded-full bg-line" style={{ width: `${Math.max(4, (sum / max) * 100)}%` }}>
                  <span className="h-full bg-accent" style={{ width: `${sum ? (r.promptTokens / sum) * 100 : 0}%` }} />
                  <span className="h-full bg-accent/40" style={{ width: `${sum ? (r.completionTokens / sum) * 100 : 0}%` }} />
                </span>
                <span className="text-xs tabular-nums text-muted">
                  {fmt(r.promptTokens)} in / {fmt(r.completionTokens)} out{r.reasoningTokens ? ` (${fmt(r.reasoningTokens)} thinking)` : ''} · {fmt(r.requests)} req{r.cached ? `, ${fmt(r.cached)} cached` : ''}
                </span>
              </li>
            );
          })}
          <li className="flex gap-4 pt-1 text-xs text-faint"><span className="flex items-center gap-1.5"><span aria-hidden="true" className="inline-block h-2 w-3 rounded-sm bg-accent" />input</span><span className="flex items-center gap-1.5"><span aria-hidden="true" className="inline-block h-2 w-3 rounded-sm bg-accent/40" />output</span></li>
        </ul>
      )}
    </Section>
  );
}

function Recent({ rows }) {
  return (
    <Section title="Recent requests" note="Metadata only. Prompts, answers and keys are never stored in this log. A ~ before a token count means it is an estimate because the provider did not report one.">
      {rows.length === 0 ? (
        <p className="rounded-panel border border-dashed border-line-strong p-6 text-sm text-muted">No requests yet. Run an analysis or test a provider and they will appear here.</p>
      ) : (
        <div className="relative overflow-x-auto rounded-panel border border-line">
          <table className="w-full min-w-[720px] border-collapse text-left text-sm">
            <thead className="bg-surface text-muted">
              <tr>
                <th className="px-4 py-2.5 font-medium">Time</th>
                <th className="px-4 py-2.5 font-medium">Task</th>
                <th className="px-4 py-2.5 font-medium">Provider and model</th>
                <th className="px-4 py-2.5 font-medium">Result</th>
                <th className="px-4 py-2.5 text-right font-medium">Time taken</th>
                <th className="px-4 py-2.5 text-right font-medium">Tokens in / out</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={`${r.at}-${i}`} className="border-t border-line">
                  <td className="px-4 py-2.5 text-muted">{timeOf(r.at)}</td>
                  <td className="px-4 py-2.5">{r.kind === 'github' ? `GitHub ${r.task}` : TASK_TITLES[r.task] ?? r.task}</td>
                  <td className="px-4 py-2.5">
                    {r.provider}
                    {r.model && <Mono className="ml-2 text-muted">{r.model}</Mono>}
                  </td>
                  <td className="px-4 py-2.5">
                    {r.ok ? <span className="text-ok">{r.cached ? 'Reused from cache' : 'Succeeded'}</span> : <span className="text-bad">Failed: {r.errorKind}</span>}
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums text-muted">{r.latencyMs != null ? `${fmt(r.latencyMs)} ms` : '-'}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums text-muted">{r.kind === 'llm' && r.promptTokens != null ? `${r.estimated ? '~' : ''}${fmt(r.promptTokens)} / ${r.estimated ? '~' : ''}${fmt(r.completionTokens ?? 0)}` : '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

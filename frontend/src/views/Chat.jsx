import { useEffect, useRef, useState } from 'react';
import { api, streamApi } from '../api.js';
import { Button, ErrorNote, Pill } from '../components/ui.jsx';
import { inputCls } from '../components/IdeaForm.jsx';
import { Markdown } from '../components/Markdown.jsx';

/** Follow-up ideas built from this analysis (no model call, no tokens). */
function suggestionsFor(a, asked) {
  const r = a.result ?? {};
  const closest = (r.candidates ?? []).find((c) => c.comparison);
  const gaps = [...(r.gapMap?.gaps ?? [])].sort((x, y) => (y.priority ?? -1) - (x.priority ?? -1));
  const gap = gaps.find((g) => g.kind !== 'crowded');
  const crowded = gaps.find((g) => g.kind === 'crowded');
  // Gap titles quote the feature they are about; use just that name so the question reads naturally.
  const feat = (g) => /"([^"]+)"/.exec(g.title)?.[1] ?? g.title;
  const gapQuestion = (g) =>
    g.kind === 'open_space' ? `How do we build "${feat(g)}" as our main differentiator?`
      : g.kind === 'missing_in_mine' ? `Should we add "${feat(g)}" to the MVP, and how would we build it?`
        : `How do we act on gap ${g.id}: ${feat(g)}?`;
  const list = [
    gap && gapQuestion(gap),
    crowded && `How do we stand out on "${feat(crowded)}", which is already common?`,
    closest && `How can we clearly stand apart from ${closest.repo.fullName}?`,
    'Which gap should we build first, and why?',
    'What should we cut from the MVP to ship faster?',
    'What is the biggest risk in our current plan?',
    'How do we explain our difference to judges in one sentence?',
  ].filter(Boolean);
  return list.filter((q) => !asked.has(q)).slice(0, 3);
}

export default function Chat({ a }) {
  const [messages, setMessages] = useState(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const end = useRef(null);
  const ready = Boolean(a.result?.candidates?.length) && a.status !== 'running';

  useEffect(() => {
    let off = false;
    api(`/api/analyses/${a.id}/chat`).then((r) => !off && setMessages(r.messages)).catch((e) => !off && setError(e));
    return () => { off = true; };
  }, [a.id]);

  const [pending, setPending] = useState(null); // { user, reply } while an answer streams in
  const abort = useRef(null);
  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => { end.current?.scrollIntoView?.({ block: 'nearest' }); }, [messages, busy, pending?.reply]);

  const send = async (msg) => {
    const body = (msg ?? text).trim();
    if (body.length < 2 || busy) return;
    setBusy(true);
    setError(null);
    setPending({ user: body, reply: '' });
    if (msg === undefined) setText('');
    const ctrl = new AbortController();
    abort.current = ctrl;
    try {
      const r = await streamApi(`/api/analyses/${a.id}/chat/stream`, {
        body: { message: body },
        signal: ctrl.signal,
        onDelta: (t) => setPending((p) => (p ? { ...p, reply: p.reply + t } : p)),
        onReset: () => setPending((p) => (p ? { ...p, reply: '' } : p)),
      });
      setMessages(r.messages);
    } catch (e) {
      if (e?.name === 'AbortError') return;
      setError(e);
      setText(body); // put the message back so it can be resent
    } finally {
      setPending(null);
      setBusy(false);
    }
  };
  const stop = () => abort.current?.abort();
  const asked = new Set((messages ?? []).filter((m) => m.role === 'user').map((m) => m.content));
  const suggestions = suggestionsFor(a, asked);

  return (
    <div className="max-w-3xl">
      <p className="text-sm text-muted">Ask about the results or how to improve the idea. Answers use only this analysis; where it does not show something, the assistant should say so. Treat suggestions as ideas to check, not facts.</p>

      <div className="mt-5 min-h-[8rem]" aria-live="polite">
        {messages === null && !error && <p className="text-sm text-muted">Loading conversation...</p>}
        {messages?.length === 0 && !pending && <p className="text-sm text-muted">No messages yet. Ask anything, or start with a suggestion below.</p>}
        <ul className="space-y-5">
          {messages?.map((m) => (
            <li key={m.id} className={m.role === 'user' ? 'ml-auto max-w-[85%] rounded-panel bg-raised px-4 py-2.5' : 'max-w-[92%]'}>
              {m.role === 'assistant' ? <Markdown>{m.content}</Markdown> : <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{m.content}</p>}
              {m.role === 'assistant' && m.meta && (
                <p className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-faint">
                  {m.meta.provider}{m.meta.model ? ` / ${m.meta.model}` : ''}
                  {m.meta.fallbackUsed && <Pill tone="warn">fallback provider</Pill>}
                  {m.meta.paid && <Pill tone="warn">paid</Pill>}
                </p>
              )}
            </li>
          ))}
        </ul>
        {pending && (
          <ul className="mt-5 space-y-5">
            <li className="ml-auto max-w-[85%] rounded-panel bg-raised px-4 py-2.5"><p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{pending.user}</p></li>
            <li className="max-w-[92%]">
              {pending.reply ? (
                <div aria-busy="true">
                  <Markdown>{pending.reply}</Markdown>
                  <span aria-hidden="true" className="mt-1 inline-block h-4 w-1.5 bg-accent" style={{ animation: 'pulse-soft 1s ease-in-out infinite' }} />
                </div>
              ) : (
                <p className="text-sm text-muted" role="status">Thinking...</p>
              )}
            </li>
          </ul>
        )}
        {ready && !busy && suggestions.length > 0 && messages !== null && (
          <div className="mt-5">
            <p className="text-xs text-muted">Suggested next questions</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {suggestions.map((q) => (
                <button key={q} type="button" onClick={() => send(q)} className="rounded-full border border-line-strong px-3 py-1 text-left text-xs text-text transition-colors hover:border-accent hover:text-accent">{q}</button>
              ))}
            </div>
          </div>
        )}
        <div ref={end} />
      </div>

      {error && <div className="mt-3"><ErrorNote title="Could not get an answer" onRetry={() => send()} retrying={busy}>{error.message} Nothing was saved; your message is back in the box.</ErrorNote></div>}

      <form className="mt-4" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <label htmlFor="chat-input" className="sr-only">Your message</label>
        <textarea id="chat-input" className={inputCls} rows={3} value={text} maxLength={2000} disabled={!ready} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); } }}
          placeholder={ready ? 'Ask a question or describe a change you are considering' : 'Available when the analysis has finished'} />
        <div className="mt-2 flex items-center gap-3">
          {busy ? <Button onClick={stop}>Stop</Button> : <Button variant="primary" type="submit" disabled={!ready || text.trim().length < 2}>Send</Button>}
          <span className="text-xs text-muted">Ctrl+Enter sends. To test a change, use the Revise idea tab.</span>
        </div>
      </form>
    </div>
  );
}

// Renders model-written text as Markdown (GitHub flavour: tables, task lists, strikethrough).
// react-markdown never renders raw HTML, and its default URL filter drops javascript: links, so model output stays inert.
import { Fragment } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

/**
 * Light, provider-agnostic cleanup of model output. Mirrors backend/src/analysis/respond.js so text that is still
 * streaming looks the same as the saved answer: hidden reasoning blocks are removed and an answer that was wrapped
 * whole in a ```markdown fence is unwrapped.
 */
export function cleanModelText(text) {
  let t = String(text ?? '');
  t = t.replace(/<think(?:ing)?>[\s\S]*?(<\/think(?:ing)?>|$)/gi, '');
  const fenced = /^\s*```(?:markdown|md)?[ \t]*\n([\s\S]*?)(?:\n```\s*)?$/i.exec(t);
  if (fenced && !/\n```/.test(fenced[1])) t = fenced[1];
  return t.replace(/\n{3,}/g, '\n\n').trim();
}

const link = ({ node, href, children, ...rest }) => (
  <a {...rest} href={href} target="_blank" rel="noreferrer noopener" className="text-accent underline decoration-accent/40 underline-offset-2 hover:decoration-accent">
    {children}
  </a>
);

// Headings are kept small: inside a chat answer or a panel they label sections, they are not page titles.
const BLOCK = {
  h1: ({ node, ...p }) => <h3 className="mt-5 mb-2 text-base font-semibold tracking-tight text-text first:mt-0" {...p} />,
  h2: ({ node, ...p }) => <h3 className="mt-5 mb-2 text-base font-semibold tracking-tight text-text first:mt-0" {...p} />,
  h3: ({ node, ...p }) => <h4 className="mt-4 mb-1.5 text-sm font-semibold text-text first:mt-0" {...p} />,
  h4: ({ node, ...p }) => <h5 className="mt-3 mb-1 text-sm font-semibold text-muted first:mt-0" {...p} />,
  h5: ({ node, ...p }) => <h6 className="mt-3 mb-1 text-sm font-medium text-muted first:mt-0" {...p} />,
  h6: ({ node, ...p }) => <h6 className="mt-3 mb-1 text-sm font-medium text-muted first:mt-0" {...p} />,
  p: ({ node, ...p }) => <p className="my-2.5 first:mt-0 last:mb-0" {...p} />,
  ul: ({ node, ...p }) => <ul className="my-2.5 list-disc space-y-1.5 pl-5 marker:text-faint first:mt-0 last:mb-0 [&_ol]:my-1.5 [&_ul]:my-1.5" {...p} />,
  ol: ({ node, ...p }) => <ol className="my-2.5 list-decimal space-y-1.5 pl-5 marker:font-mono marker:text-xs marker:text-faint first:mt-0 last:mb-0 [&_ol]:my-1.5 [&_ul]:my-1.5" {...p} />,
  li: ({ node, ...p }) => <li className="pl-1 [&>p]:my-1" {...p} />,
  strong: ({ node, ...p }) => <strong className="font-semibold text-text" {...p} />,
  em: ({ node, ...p }) => <em className="italic" {...p} />,
  a: link,
  blockquote: ({ node, ...p }) => <blockquote className="my-3 border-l-2 border-line-strong pl-3 text-muted" {...p} />,
  hr: () => <hr className="my-4 border-line" />,
  code: ({ node, ...p }) => <code className="rounded bg-raised px-1.5 py-0.5 font-mono text-[0.8em] text-text" {...p} />,
  pre: ({ node, ...p }) => (
    <pre className="my-3 overflow-x-auto rounded-panel border border-line bg-surface p-3 font-mono text-[0.8rem] leading-relaxed [&_code]:bg-transparent [&_code]:p-0 [&_code]:text-[inherit]" {...p} />
  ),
  table: ({ node, ...p }) => (
    <div className="my-3 overflow-x-auto rounded-panel border border-line">
      <table className="w-full border-collapse text-left text-[0.85rem]" {...p} />
    </div>
  ),
  thead: ({ node, ...p }) => <thead className="bg-surface text-muted" {...p} />,
  th: ({ node, ...p }) => <th className="border-b border-line px-3 py-2 font-medium" {...p} />,
  td: ({ node, ...p }) => <td className="border-t border-line px-3 py-2 align-top" {...p} />,
  input: ({ node, ...p }) => <input {...p} disabled className="mr-1.5 size-3.5 translate-y-0.5 accent-[#8aa4ff]" />,
};

/** A full answer: headings, lists, tables, code. */
export function Markdown({ children, className = '' }) {
  return (
    <div className={`min-w-0 max-w-[72ch] break-words text-sm leading-[1.7] text-text ${className}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={BLOCK}>{cleanModelText(children)}</ReactMarkdown>
    </div>
  );
}

const INLINE_ALLOWED = ['p', 'strong', 'em', 'del', 'code', 'a', 'br'];
const INLINE = { ...BLOCK, p: ({ children }) => <Fragment>{children} </Fragment> };

/**
 * One short field (a summary, a reason, a list item). Bold, italics, code and links render; block syntax such as
 * headings or bullets is unwrapped to its text, so no raw markers (#, **, `) ever show.
 */
export function InlineMarkdown({ children }) {
  if (children == null || children === '') return null;
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={INLINE} allowedElements={INLINE_ALLOWED} unwrapDisallowed>
      {cleanModelText(children)}
    </ReactMarkdown>
  );
}

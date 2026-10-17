// Provider-agnostic cleanup of free-text model answers. Groq, Gemini and DeepSeek differ in small ways (some leak
// <think> blocks, some wrap the whole answer in a ```markdown fence), so every answer passes through the same steps
// before it is stored or shown. Mirrored in frontend/src/components/Markdown.jsx for text that is still streaming.

export function cleanModelText(text) {
  let t = String(text ?? '');
  t = t.replace(/<think(?:ing)?>[\s\S]*?(<\/think(?:ing)?>|$)/gi, '');
  const fenced = /^\s*```(?:markdown|md)?[ \t]*\n([\s\S]*?)(?:\n```\s*)?$/i.exec(t);
  if (fenced && !/\n```/.test(fenced[1])) t = fenced[1];
  return t.replace(/\n{3,}/g, '\n\n').trim();
}

export const CUT_OFF_NOTE = '\n\n_The answer reached the length limit and was cut off. Ask for the rest, or for a shorter version._';

/** Clean the text and say so when the provider stopped at the output limit, instead of silently showing half an answer. */
export function finishAnswer(content, finishReason) {
  const t = cleanModelText(content);
  if (!t) return '';
  return finishReason === 'length' ? `${t}${CUT_OFF_NOTE}` : t;
}

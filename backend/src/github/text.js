// Small, dependency-free text helpers used to turn a project idea into search terms.
// This is deliberately simple. Semantic matching (embeddings) happens later in the AI service.

const STOPWORDS = new Set(
  `a about above after again against all also am an and any are as at be because been before being below between both but by
can could did do does doing down during each few for from further had has have having he her here hers him his how i if in into
is it its itself just me more most my no nor not now of off on once only or other our out over own same she should so some such
than that the their them then there these they this those through to too under until up very was we were what when where which
while who whom why will with would you your yours
app apps application applications platform platforms system systems tool tools solution solutions project projects
using use used uses based powered develop developing build building built create creating provide provides providing
help helps helping allow allows allowing enable enables enabling support supports supporting make makes making
new via via also etc eg ie want need needs like get gets able will include includes including feature features
users user people one two three way ways`
    .split(/\s+/)
    .filter(Boolean),
);

/** Tokenize into lowercase search-friendly terms (keeps things like c++, node.js, ml). */
export function tokenize(text) {
  if (!text) return [];
  const out = [];
  const matches = String(text).toLowerCase().match(/[a-z0-9][a-z0-9+#.]*[a-z0-9+#]|[a-z0-9]/g) ?? [];
  for (const m of matches) out.push(m.replace(/\.+$/, ''));
  return out;
}

/** Top keywords by frequency, with a small bonus for appearing early. Stable and deterministic. */
export function extractKeywords(text, max = 8) {
  const tokens = tokenize(text);
  const score = new Map();
  tokens.forEach((t, i) => {
    if (t.length < 3 && !['ai', 'ml', 'ar', 'vr', 'ui', 'ux'].includes(t)) return;
    if (STOPWORDS.has(t) || /^\d+$/.test(t)) return;
    const early = 1 + Math.max(0, 20 - i) / 40; // up to +50% for the first 20 tokens
    score.set(t, (score.get(t) ?? 0) + early);
  });
  return [...score.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, max)
    .map(([t]) => t);
}

/**
 * Make an arbitrary string safe to use as a GitHub search query.
 * Used for rule-generated AND model-generated queries: model output is a suggestion, never trusted.
 * Strips search qualifiers (`user:`, `org:`, `repo:`, `in:` ...), boolean operators, quotes and symbols.
 */
export function sanitizeQueryText(input, { maxWords = 8, maxChars = 120 } = {}) {
  if (typeof input !== 'string') return '';
  const words = input
    .replace(/[\u0000-\u001f]/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !w.includes(':') && !/^(AND|OR|NOT)$/i.test(w))
    .map((w) => w.replace(/[^A-Za-z0-9+#.-]/g, '').replace(/^[-.]+|[-.]+$/g, ''))
    .filter((w) => w.length >= 2);
  const seen = new Set();
  const unique = [];
  for (const w of words) {
    const k = w.toLowerCase();
    if (!seen.has(k)) {
      seen.add(k);
      unique.push(w);
    }
  }
  let q = unique.slice(0, maxWords).join(' ');
  if (q.length > maxChars) q = q.slice(0, maxChars).replace(/\s+\S*$/, '');
  return q.trim();
}

// README sections that rarely say what a project does. Dropped before the length cap, so the budget holds real content.
const BOILERPLATE = /^(install(ation|ing)?|setup|requirements|prerequisites|dependencies|build(ing)?( from source)?|development|running tests|tests?|testing|deploy(ment)?|docker|licen[cs]e|contribut(e|ing|ors?)|code of conduct|changelog|change log|release notes|history|acknowledg(e)?ments?|credits|thanks|sponsors?|backers|donate|donations?|support( (us|me|this project))?|funding|authors?|maintainers?|contact|faq|table of contents|contents|toc|star history|citation|cite|badges?|stargazers)\b/i;

function dropSections(md) {
  const out = [];
  let skipDepth = 0;
  for (const line of md.split('\n')) {
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      const depth = h[1].length;
      const title = h[2].replace(/[^\p{L}\p{N}\s]/gu, ' ').trim();
      if (skipDepth && depth > skipDepth) continue; // subsection of a skipped section
      skipDepth = depth > 1 && BOILERPLATE.test(title) ? depth : 0; // never drop the H1 title
      if (skipDepth) continue;
    } else if (skipDepth) continue;
    out.push(line);
  }
  return out.join('\n');
}

/**
 * Clean README markdown for analysis: drop comments, images, badges, code blocks, HTML tags, link URLs,
 * link-only lines and boilerplate sections (install, license, contributing...). Then cap the length.
 */
export function cleanReadme(markdown, maxChars) {
  const total = markdown.length;
  let text = String(markdown)
    .replace(/\r\n?/g, '\n')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, '') // fenced code blocks
    .replace(/\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)/g, '') // linked badges, before plain images
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/<img[^>]*>/gi, '')
    .replace(/<(br|hr)\s*\/?>/gi, '\n')
    .replace(/<\/?[a-z][^>]*>/gi, '') // other HTML tags, keep their text
    .replace(/\[([^\]]+)\]\((?:[^()]|\([^)]*\))*\)/g, '$1') // [text](url) -> text
    .replace(/^\[[^\]]+\]:\s*\S+.*$/gm, '') // reference-style link definitions
    .replace(/^\s*(https?:\/\/\S+\s*)+$/gm, '') // bare URL lines
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
  text = dropSections(text)
    .split('\n')
    .filter((l) => !/^\s*([-*|:]\s*)+$/.test(l) || /\|/.test(l)) // separator rows of nothing, keep table rules
    .join('\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const truncated = text.length > maxChars;
  if (truncated) text = text.slice(0, maxChars).replace(/\s+\S*$/, '') + '\n[truncated]';
  return { text, truncated, totalChars: total };
}

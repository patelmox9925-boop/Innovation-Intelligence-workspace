// Evidence handling. The model may only cite evidence ids we gave it, and must quote text that really appears there.
// Anything it cannot back with a verified quote is downgraded, never silently accepted.

const norm = (s) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[`*_#>\[\]()|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Turn the ranking output + repo metadata into numbered evidence items (E0 = GitHub metadata). */
// 5 items x 400 chars: metadata plus the README passages that best match the proposed features (they come first).
export function buildEvidence(repo, rankEntry, { maxItems = 5, maxChars = 400 } = {}) {
  const items = [];
  const meta = [
    repo.description && `Description: ${repo.description}`,
    repo.topics?.length && `Topics: ${repo.topics.join(', ')}`,
    repo.language && `Primary language: ${repo.language}`,
  ]
    .filter(Boolean)
    .join('\n');
  if (meta) items.push({ id: 'E0', kind: 'metadata', source: 'GitHub repository metadata', url: repo.url, text: meta });

  const seen = new Set();
  const pool = [...(rankEntry?.featureMatches ?? []), ...(rankEntry?.evidence ?? [])];
  for (const e of pool) {
    if (items.length >= maxItems) break;
    if (!e.chunkId || seen.has(e.chunkId) || e.source === 'description') continue; // description chunk duplicates E0
    seen.add(e.chunkId);
    items.push({
      id: `E${items.length}`,
      kind: 'readme',
      source: `README of ${repo.fullName}`,
      url: repo.url ? `${repo.url}#readme` : null,
      chunkId: e.chunkId,
      similarity: e.similarity,
      text: String(e.text).slice(0, maxChars),
    });
  }
  return items;
}

/**
 * Keep only references whose id exists AND whose quote really appears in that evidence text.
 * Returns {kept, rejected}. A quote shorter than 8 characters cannot be verified and is rejected.
 */
export function verifyRefs(refs, evidence) {
  const byId = new Map(evidence.map((e) => [e.id, e]));
  const kept = [];
  const rejected = [];
  for (const r of Array.isArray(refs) ? refs : []) {
    const id = typeof r === 'string' ? r : r?.id;
    const quote = typeof r === 'string' ? '' : String(r?.quote ?? '');
    const ev = byId.get(id);
    if (!ev) {
      rejected.push({ id, reason: 'unknown_evidence_id' });
      continue;
    }
    const q = norm(quote);
    if (q.length < 8) {
      rejected.push({ id, reason: 'quote_missing_or_too_short' });
      continue;
    }
    if (!norm(ev.text).includes(q)) {
      rejected.push({ id, reason: 'quote_not_found_in_evidence' });
      continue;
    }
    if (!kept.some((k) => k.id === id && k.quote === quote.trim())) kept.push({ id, quote: quote.trim().slice(0, 240), source: ev.source, url: ev.url });
  }
  return { kept, rejected };
}

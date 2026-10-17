"""Hybrid ranking: semantic similarity + keyword overlap + small metadata signal.

The score is a RELATIVE ranking signal for choosing which candidates deserve a closer (LLM) comparison. It is not a
probability that two projects are duplicates. The band (low / moderate / high) uses heuristic thresholds per backend
that have not been calibrated against labelled data; every response says so.
"""
from __future__ import annotations

import math
from collections import Counter

import numpy as np

from .textproc import chunk_text, content_tokens

WEIGHTS = {True: (0.65, 0.25, 0.10), False: (0.50, 0.40, 0.10)}  # keyed by backend.semantic
BAND_THRESHOLDS = {True: (0.50, 0.32), False: (0.30, 0.15)}  # (high, moderate)


def band(score: float, semantic: bool) -> str:
    hi, mod = BAND_THRESHOLDS[semantic]
    return "high" if score >= hi else "moderate" if score >= mod else "low"


def idea_units(idea: dict) -> tuple[str, list[str]]:
    overall = " . ".join(x for x in [idea.get("name"), idea.get("problem"), idea.get("description")] if x)
    features = [f for f in (idea.get("features") or []) if f and f.strip()]
    if not overall and features:
        overall = " . ".join(features)
    return overall.strip(), features


def candidate_chunks(c: dict) -> list[dict]:
    chunks = []
    head = " ".join(x for x in [c.get("fullName"), c.get("description"), " ".join(c.get("topics") or [])] if x).strip()
    if head:
        chunks.append({"source": "description", "text": head})
    for i, t in enumerate(chunk_text(c.get("readme") or "")):
        chunks.append({"source": "readme", "text": t, "readmeChunk": i})
    for i, ch in enumerate(chunks):
        ch["chunkId"] = f"{c.get('fullName', '?')}#{i}"
    return chunks


def _idf(docs_tokens: list[set[str]]) -> dict[str, float]:
    n = len(docs_tokens)
    df = Counter(t for d in docs_tokens for t in d)
    return {t: math.log((n + 1) / (c + 0.5)) + 0.2 for t, c in df.items()}


def rank(idea: dict, candidates: list[dict], embedder, cache, top_evidence: int = 3) -> dict:
    overall, features = idea_units(idea)
    semantic = bool(embedder.semantic)
    w_sem, w_kw, w_meta = WEIGHTS[semantic]

    # ---- build every text to embed once, then embed through the cache
    per_cand = [candidate_chunks(c) for c in candidates]
    unit_texts = ([overall] if overall else []) + features
    all_texts = unit_texts + [ch["text"] for chunks in per_cand for ch in chunks]
    vecs = cache.embed(embedder, all_texts) if all_texts else np.zeros((0, 1), dtype=np.float32)
    unit_vecs = vecs[: len(unit_texts)]
    overall_vec = unit_vecs[0] if overall else None
    feat_vecs = unit_vecs[1:] if overall else unit_vecs
    offset = len(unit_texts)

    # ---- keyword side
    idea_tokens = Counter(content_tokens(" ".join([overall] + features + (idea.get("techStack") or []))))
    idea_terms = [t for t, _ in idea_tokens.most_common(30)]
    cand_token_sets = [set(content_tokens(" ".join(ch["text"] for ch in chunks))) for chunks in per_cand]
    idf = _idf(cand_token_sets) if cand_token_sets else {}
    tech = {t.lower() for t in (idea.get("techStack") or [])}

    results = []
    for c, chunks, toks in zip(candidates, per_cand, cand_token_sets):
        n = len(chunks)
        cvecs = vecs[offset : offset + n]
        offset += n
        evidence, feature_matches, sem = [], [], 0.0
        if n and len(unit_texts):
            overall_sims = cvecs @ overall_vec if overall_vec is not None else None
            parts = []
            if overall_sims is not None:
                parts.append(float(overall_sims.max()))
                for j in np.argsort(-overall_sims)[:top_evidence]:
                    evidence.append({"chunkId": chunks[j]["chunkId"], "source": chunks[j]["source"], "text": chunks[j]["text"][:700], "similarity": round(float(overall_sims[j]), 3), "matchedTo": "idea"})
            if len(feat_vecs):
                fs = cvecs @ feat_vecs.T  # chunks x features
                best = fs.argmax(axis=0)
                for fi, bj in enumerate(best):
                    feature_matches.append({"feature": features[fi], "chunkId": chunks[bj]["chunkId"], "source": chunks[bj]["source"], "text": chunks[bj]["text"][:500], "similarity": round(float(fs[bj, fi]), 3)})
                parts.append(float(np.mean(fs.max(axis=0))))
            sem = max(0.0, float(np.mean(parts))) if parts else 0.0
        # keyword: idf-weighted share of the idea's terms present anywhere in the candidate
        tot = sum(idf.get(t, 1.0) for t in idea_terms) or 1.0
        kw = sum(idf.get(t, 1.0) for t in idea_terms if t in toks) / tot
        # metadata: stack overlap only (stars/recency say nothing about similarity)
        meta = 0.0
        if tech:
            lang = (c.get("language") or "").lower()
            topics = {t.lower() for t in (c.get("topics") or [])}
            meta = min(1.0, (0.5 if lang in tech else 0.0) + 0.5 * (len(tech & topics) / max(1, len(tech))) + (0.25 if tech & toks else 0.0))
        score = w_sem * sem + w_kw * kw + w_meta * meta
        results.append({
            "id": c.get("id"), "fullName": c.get("fullName"),
            "score": round(score, 4), "band": band(score, semantic),
            "components": {"semantic": round(sem, 4), "keyword": round(kw, 4), "metadata": round(meta, 4)},
            "evidence": evidence, "featureMatches": feature_matches,
            "basis": {"hasReadme": any(ch["source"] == "readme" for ch in chunks), "chunksCompared": n},
        })
    results.sort(key=lambda r: (-r["score"], str(r["fullName"])))
    for i, r in enumerate(results, 1):
        r["rank"] = i
    return {
        "results": results,
        "method": {
            "backend": embedder.backend, "model": embedder.model, "semantic": semantic,
            "weights": {"semantic": w_sem, "keyword": w_kw, "metadata": w_meta},
            "bandThresholds": {"high": BAND_THRESHOLDS[semantic][0], "moderate": BAND_THRESHOLDS[semantic][1]},
            "calibrated": False,
            "note": ("Relative ranking signal from a semantic model plus keyword overlap; thresholds are heuristic, not calibrated." if semantic
                     else "FALLBACK: lexical hashing, not semantic. It matches shared words, so paraphrases and synonyms can be missed. Install the semantic model for better results."),
        },
        "cache": cache.stats(),
    }

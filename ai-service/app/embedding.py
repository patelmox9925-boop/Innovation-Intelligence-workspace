"""Embedding backends.

Two backends, always labelled in every response:
  * "sentence-transformers": real semantic model (default all-MiniLM-L6-v2, ~90 MB, downloaded on first use).
  * "hashing": a deterministic lexical fallback (signed feature hashing of words and word pairs). It captures shared
    vocabulary, NOT meaning. It is used only when the real model is unavailable, and results say so.
The model is loaded lazily on the first request so the service starts instantly.
"""
from __future__ import annotations

import hashlib
import os
import threading
from typing import Protocol

import numpy as np

from .textproc import content_tokens

DEFAULT_MODEL = "sentence-transformers/all-MiniLM-L6-v2"


class Embedder(Protocol):
    backend: str
    model: str
    semantic: bool  # True only for real semantic models

    def embed(self, texts: list[str]) -> np.ndarray: ...


class HashingEmbedder:
    backend = "hashing"
    model = "hashing-v1-1024"
    semantic = False

    def __init__(self, dim: int = 1024):
        self.dim = dim

    def _vec(self, text: str) -> np.ndarray:
        v = np.zeros(self.dim, dtype=np.float32)
        toks = content_tokens(text)
        feats = toks + [f"{a}_{b}" for a, b in zip(toks, toks[1:])]
        counts: dict[str, int] = {}
        for f in feats:
            counts[f] = counts.get(f, 0) + 1
        for f, c in counts.items():
            h = int.from_bytes(hashlib.blake2b(f.encode(), digest_size=8).digest(), "little")
            sign = 1.0 if (h >> 63) & 1 else -1.0
            v[h % self.dim] += sign * (1.0 + np.log(c)) * (1.0 if "_" not in f else 0.7)
        n = np.linalg.norm(v)
        return v / n if n else v

    def embed(self, texts: list[str]) -> np.ndarray:
        if not texts:
            return np.zeros((0, self.dim), dtype=np.float32)
        return np.stack([self._vec(t) for t in texts])


class SentenceTransformerEmbedder:
    backend = "sentence-transformers"
    semantic = True

    def __init__(self, model_name: str):
        from sentence_transformers import SentenceTransformer  # may raise ImportError

        self.model = model_name
        self._m = SentenceTransformer(model_name, device="cpu")

    def embed(self, texts: list[str]) -> np.ndarray:
        if not texts:
            return np.zeros((0, 384), dtype=np.float32)
        out = self._m.encode(texts, batch_size=32, normalize_embeddings=True, show_progress_bar=False)
        return np.asarray(out, dtype=np.float32)


class EmbedderManager:
    """Lazy, thread-safe selection of the embedding backend with an honest status."""

    def __init__(self, preference: str | None = None, model_name: str | None = None, factory=None):
        self.preference = (preference or os.getenv("EMBEDDING_BACKEND", "auto")).lower()
        self.model_name = model_name or os.getenv("EMBEDDING_MODEL", DEFAULT_MODEL)
        self._factory = factory or SentenceTransformerEmbedder
        self._lock = threading.Lock()
        self._embedder: Embedder | None = None
        self.state = "not_loaded"  # not_loaded | ready | fallback
        self.reason: str | None = None

    def get(self) -> Embedder:
        if self._embedder is not None:
            return self._embedder
        with self._lock:
            if self._embedder is not None:
                return self._embedder
            if self.preference == "hashing":
                self._embedder, self.state, self.reason = HashingEmbedder(), "fallback", "EMBEDDING_BACKEND=hashing (chosen explicitly)."
            else:
                try:
                    self._embedder, self.state = self._factory(self.model_name), "ready"
                except Exception as e:  # ImportError, download failure, offline, disk...
                    self._embedder, self.state = HashingEmbedder(), "fallback"
                    self.reason = f"Semantic model unavailable ({type(e).__name__}: {str(e)[:160]}). Using lexical fallback."
            return self._embedder

    def status(self) -> dict:
        e = self._embedder
        return {
            "state": self.state,
            "backend": e.backend if e else None,
            "model": e.model if e else self.model_name,
            "semantic": bool(e.semantic) if e else None,
            "preference": self.preference,
            "reason": self.reason,
        }

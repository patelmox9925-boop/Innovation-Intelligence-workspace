"""Embedding cache: SQLite, keyed by sha256(backend|model|text). Same text is never embedded twice."""
from __future__ import annotations

import hashlib
import os
import sqlite3
import threading

import numpy as np


class EmbeddingCache:
    def __init__(self, path: str | None = None):
        path = path or os.getenv("EMBEDDING_CACHE_PATH", os.path.join(os.path.dirname(__file__), "..", ".cache", "embeddings.db"))
        if path != ":memory:":
            os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        self._db = sqlite3.connect(path, check_same_thread=False)
        self._db.execute("CREATE TABLE IF NOT EXISTS emb (k TEXT PRIMARY KEY, dim INTEGER NOT NULL, v BLOB NOT NULL)")
        self._lock = threading.Lock()
        self.hits = 0
        self.misses = 0

    @staticmethod
    def key(backend: str, model: str, text: str) -> str:
        return hashlib.sha256(f"{backend}|{model}|{text}".encode()).hexdigest()

    def embed(self, embedder, texts: list[str]) -> np.ndarray:
        keys = [self.key(embedder.backend, embedder.model, t) for t in texts]
        found: dict[str, np.ndarray] = {}
        with self._lock:
            for i in range(0, len(keys), 500):
                part = keys[i : i + 500]
                rows = self._db.execute(f"SELECT k, v FROM emb WHERE k IN ({','.join('?' * len(part))})", part).fetchall()
                for k, blob in rows:
                    found[k] = np.frombuffer(blob, dtype=np.float32)
        todo = list(dict.fromkeys(i for i, k in enumerate(keys) if k not in found))
        if todo:
            uniq: dict[str, str] = {keys[i]: texts[i] for i in todo}
            vecs = embedder.embed(list(uniq.values()))
            with self._lock:
                self._db.executemany(
                    "INSERT OR REPLACE INTO emb (k, dim, v) VALUES (?, ?, ?)",
                    [(k, int(v.shape[0]), v.astype(np.float32).tobytes()) for k, v in zip(uniq.keys(), vecs)],
                )
                self._db.commit()
            for k, v in zip(uniq.keys(), vecs):
                found[k] = v.astype(np.float32)
        self.misses += len(todo)
        self.hits += len(texts) - len(todo)
        if not texts:
            return embedder.embed([])
        return np.stack([found[k] for k in keys])

    def stats(self) -> dict:
        n = self._db.execute("SELECT COUNT(*) FROM emb").fetchone()[0]
        return {"entries": n, "hits": self.hits, "misses": self.misses}

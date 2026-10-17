"""AI service (FastAPI): embeddings and hybrid ranking. Holds NO API keys; hosted-LLM calls go through the Node router."""
import platform
import time

from fastapi import FastAPI
from pydantic import BaseModel, Field

from app.embcache import EmbeddingCache
from app.embedding import EmbedderManager
from app.ranking import rank

SERVICE_VERSION = "0.2.0"
STARTED_AT = time.time()

app = FastAPI(title="Innovation Workspace AI Service", version=SERVICE_VERSION)
manager = EmbedderManager()
cache = EmbeddingCache()


class Idea(BaseModel):
    name: str | None = None
    description: str | None = None
    problem: str | None = None
    targetUsers: str | None = None
    features: list[str] = Field(default_factory=list, max_length=30)
    techStack: list[str] = Field(default_factory=list, max_length=20)


class Candidate(BaseModel):
    id: int | str | None = None
    fullName: str
    description: str | None = ""
    topics: list[str] = Field(default_factory=list)
    language: str | None = None
    readme: str | None = None


class RankRequest(BaseModel):
    idea: Idea
    candidates: list[Candidate] = Field(max_length=40)


@app.get("/health")
def health() -> dict:
    st = manager.status()
    loaded = st["state"] != "not_loaded"
    return {
        "status": "ok",
        "service": "ai-service",
        "version": SERVICE_VERSION,
        "python": platform.python_version(),
        "uptime_s": round(time.time() - STARTED_AT, 1),
        # Truthful: ranking always works (lexical fallback at worst); "embeddings" means a REAL semantic model is loaded.
        "capabilities": {"embeddings": st["state"] == "ready", "ranking": True},
        "embedding": st | {"loaded": loaded, "note": None if loaded else "Model loads on first ranking request (first run downloads ~90 MB)."},
        "embeddingCache": cache.stats(),
    }


@app.post("/rank")
def rank_endpoint(req: RankRequest) -> dict:
    embedder = manager.get()
    out = rank(req.idea.model_dump(), [c.model_dump() for c in req.candidates], embedder, cache)
    out["embedding"] = manager.status()
    return out

import numpy as np

from app.embcache import EmbeddingCache
from app.embedding import EmbedderManager, HashingEmbedder
from app.ranking import band, rank
from app.textproc import chunk_text


class FakeSemantic:
    """Deterministic 'semantic' embedder: maps synonym groups onto shared axes so paraphrases match."""
    backend, model, semantic = "fake-semantic", "fake-1", True
    GROUPS = [{"water", "irrigate", "hydrate"}, {"plant", "plants", "houseplant", "garden", "flora"}, {"remind", "alert", "notify"}, {"compiler", "assembly", "c"}]
    calls = 0

    def embed(self, texts):
        FakeSemantic.calls += len(texts)
        out = np.zeros((len(texts), len(self.GROUPS) + 1), dtype=np.float32)
        for i, t in enumerate(texts):
            words = set(t.lower().replace(".", " ").split())
            for g, grp in enumerate(self.GROUPS):
                out[i, g] = len(words & grp)
            out[i, -1] = 0.05
            n = np.linalg.norm(out[i])
            out[i] /= n
        return out


IDEA = {"name": "LeafMinder", "description": "Notify people to irrigate their garden", "features": ["alert to hydrate plants"]}
CANDS = [
    {"id": 1, "fullName": "x/compiler", "description": "tiny c compiler", "readme": "Compiles c to assembly."},
    {"id": 2, "fullName": "y/flora", "description": "flora care", "readme": "We remind you to water the houseplant."},
]


def test_semantic_backend_finds_paraphrase_that_lexical_misses():
    sem = rank(IDEA, CANDS, FakeSemantic(), EmbeddingCache(":memory:"))
    assert sem["results"][0]["fullName"] == "y/flora"
    assert sem["method"]["semantic"] is True
    lex = rank(IDEA, CANDS, HashingEmbedder(), EmbeddingCache(":memory:"))
    s = {r["fullName"]: r["components"]["semantic"] for r in sem["results"]}
    l = {r["fullName"]: r["components"]["semantic"] for r in lex["results"]}
    assert s["y/flora"] > l["y/flora"]


def test_evidence_and_feature_matches_reference_real_chunks():
    out = rank(IDEA, CANDS, FakeSemantic(), EmbeddingCache(":memory:"))
    top = out["results"][0]
    assert top["evidence"] and top["featureMatches"]
    assert all(e["chunkId"].startswith("y/flora#") for e in top["evidence"])
    assert top["featureMatches"][0]["feature"] == "alert to hydrate plants"
    assert top["basis"]["hasReadme"] is True
    assert [r["rank"] for r in out["results"]] == [1, 2]


def test_embedding_cache_never_re_embeds_same_text():
    FakeSemantic.calls = 0
    c = EmbeddingCache(":memory:")
    rank(IDEA, CANDS, FakeSemantic(), c)
    first = FakeSemantic.calls
    rank(IDEA, CANDS, FakeSemantic(), c)
    assert first > 0 and FakeSemantic.calls == first
    assert c.stats()["hits"] > 0


def test_cache_is_keyed_by_backend():
    c = EmbeddingCache(":memory:")
    c.embed(FakeSemantic(), ["hello world"])
    FakeSemantic.calls = 0
    c.embed(HashingEmbedder(), ["hello world"])  # different backend: must compute
    assert c.stats()["entries"] == 2


def test_candidate_without_readme_is_ranked_but_flagged():
    out = rank(IDEA, [{"id": 3, "fullName": "z/none", "description": "garden notify", "readme": None}], FakeSemantic(), EmbeddingCache(":memory:"))
    assert out["results"][0]["basis"]["hasReadme"] is False


def test_empty_candidates_and_empty_idea():
    assert rank(IDEA, [], FakeSemantic(), EmbeddingCache(":memory:"))["results"] == []
    out = rank({}, CANDS, FakeSemantic(), EmbeddingCache(":memory:"))
    assert all(r["score"] >= 0 for r in out["results"])


def test_manager_falls_back_when_model_cannot_load():
    def boom(_):
        raise OSError("offline")
    m = EmbedderManager(preference="auto", factory=boom)
    e = m.get()
    assert e.backend == "hashing" and m.state == "fallback" and "offline" in m.reason


def test_manager_uses_real_backend_when_it_loads():
    m = EmbedderManager(preference="auto", factory=lambda name: FakeSemantic())
    assert m.get().backend == "fake-semantic" and m.state == "ready"


def test_bands_differ_by_backend():
    assert band(0.35, True) == "moderate" and band(0.35, False) == "high"


def test_chunking_respects_size_and_limits():
    text = "\n\n".join(f"Paragraph {i}. " + "word " * 60 for i in range(60))
    ch = chunk_text(text, target=700, max_chunks=24)
    assert 1 < len(ch) <= 24 and all(len(c) < 1500 for c in ch)
    assert chunk_text("") == [] and chunk_text("tiny") == []

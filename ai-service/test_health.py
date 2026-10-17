from fastapi.testclient import TestClient

import main

client = TestClient(main.app)


def test_health_is_truthful_before_model_load():
    body = client.get("/health").json()
    assert body["status"] == "ok"
    assert body["capabilities"]["ranking"] is True
    # Nothing loaded yet, so a real semantic model must not be claimed.
    assert body["embedding"]["state"] == "not_loaded"
    assert body["capabilities"]["embeddings"] is False


def test_rank_endpoint_falls_back_and_says_so(monkeypatch):
    main.manager.preference = "hashing"
    main.manager._embedder = None
    main.cache = main.EmbeddingCache(":memory:")
    r = client.post("/rank", json={
        "idea": {"name": "Plant care", "description": "App that reminds people to water houseplants", "features": ["watering reminders"]},
        "candidates": [
            {"fullName": "a/waterbot", "description": "houseplant watering reminders", "readme": "Reminds you to water your houseplants on schedule."},
            {"fullName": "b/compiler", "description": "a C compiler", "readme": "Compiles C code to x86 assembly."},
        ],
    })
    assert r.status_code == 200
    body = r.json()
    assert [x["fullName"] for x in body["results"]][0] == "a/waterbot"
    assert body["method"]["semantic"] is False and "FALLBACK" in body["method"]["note"]
    h = client.get("/health").json()
    assert h["capabilities"]["embeddings"] is False and h["embedding"]["state"] == "fallback"

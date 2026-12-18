# Implementation Plan

Each phase runs only when the user requests it. Status lives in `PROJECT_STATE.md`.

| Phase | Goal | Key deliverables | Exit check |
|---|---|---|---|
| 0 Audit | Baseline | `docs/CODEBASE_AUDIT.md`, compliance skeleton | **DONE** |
| 1 Stabilize | Fix P0-6 and P1-1/2/3, env validation, cancel endpoint, migration framework (schema_version), split public health from admin settings | `npm audit` clean, `npm run check` green, new tests | check green |
| 2 OAW foundation | Read spec §1–6, SKILL.md and references, examples. Copy the runtime unchanged into `frontend/public/runtime/`. Add the manifest, network, `links.json` and an action bridge exposing real actions (`search_repositories`, `get_search_coverage`, `retrieve_analysis`, `compare_features`, `identify_innovation_gaps`, `refine_idea`, `generate_blueprint`, `export_report`). Use one front agent plus minimal specialists. | public files served with the correct MIME and CORS; local checker run with `--local-site` | file and page checks recorded in `docs/conformance/` |
| 3 GitHub | Separate search/core budgets, jittered backoff, single-flight, cancellation, coverage | tests | |
| 4 Local ML | Install and benchmark MiniLM or bge-small (CPU); add BM25; hybrid ranking; markdown chunking | benchmark in `docs/PERFORMANCE.md` | |
| 5 Repo intelligence DB | Public repo, chunk, feature and evidence tables keyed by content hash and extractor version; L1 LRU; TTLs; privacy separation | migrations and tests | |
| 6 Token optimization | Context compression, incremental reanalysis, per-stage budgets, loop limits | `npm run tokens` vs baseline | |
| 7 Router | Capability registry, OpenRouter and Ollama adapters, RPM/RPD/TPM/TPD buckets, no paid fallback | tests | |
| 8 Auth and trials | Google OAuth, HttpOnly sessions, ownership checks, atomic 2-trial ledger with idempotency and refunds, judge entitlement (configured allow-list) | concurrency tests | |
| 9 BYOK | Runtime-native credentials, sentinel-key leak tests | tests | |
| 10 Security | CSP compatible with the runtime, CSRF, SSRF review, privacy page, secret scan of the build | `docs/SECURITY.md` | |
| 11 Evidence | Status taxonomy, quote and context validation, benchmark fixtures (20+) | metrics | |
| 12 Local LLM | Optional Ollama worker behind a flag | | |
| 13 UX | Landing page, agent panel, provider settings, responsive | Playwright | |
| 14 Admin | Admin-only metrics and config | | |
| 15 Bench | Reproducible benchmarks | `docs/PERFORMANCE.md` | |
| 16 Tests | Unit, integration, E2E, security | `docs/TEST_RESULTS.md` | |
| 17 Conformance | Full local and deployed official checks | `docs/conformance/` | |
| 18 Deploy | Free-tier host with a persistent DB and HTTPS (needs user authorization) | `docs/DEPLOYMENT.md` | |
| 19 Submission | README, video script, checklist | | |
| 20 Review | Judge-style review and fixes | | |

Ordering note: Phase 2 comes right after Phase 1, so conformance shapes the later API design (Phase 8 auth must not block the public agent files or the runtime).

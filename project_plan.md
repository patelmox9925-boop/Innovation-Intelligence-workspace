# Project Plan: AI-Powered Duplicate Project and Idea Detection (PS-5)

## Problem Statement (from PS-5)
Develop an AI-powered platform that analyzes project proposals and existing repositories to identify similar ideas, overlapping features, and opportunities for innovation. The system should explain similarities and recommend ways to make projects more distinctive.

## CURRENT STATE (read this first when resuming)
Last updated: 2026-10-17 ~12:15 IST (ALL 9 phases built; token optimisation steps 1-12, UI steps 13-21 and answer-quality pass done). Build location: `innovation-workspace/` (zip delivered to user).

| Phase (user's numbering) | Plan steps | Status |
|---|---|---|
| 1 Scaffold | Step 1 (architecture), Step 2 (setup) | DONE |
| 2 GitHub discovery | Step 3 | DONE (live GitHub path NOT yet verified, see below) |
| 3 LLM router | Step 6 (router), part of Step 8 (settings API), part of Step 9 (settings page) | DONE (live provider calls NOT yet verified) |
| 4 Embeddings and ranking | Step 4 | DONE in code, 12 pytest tests pass. Real model (all-MiniLM-L6-v2, ~90 MB) NOT downloaded/tested here (huggingface.co blocked in sandbox); lexical fallback is labelled everywhere |
| 5 Analysis | Step 5 | DONE (evidence-quote verification, 5 dimensions, matrix, assessment, second-opinion flagging); tested with simulated models only |
| 6 Gap Map and blueprint | Step 7 | DONE (derived gaps + model rationale, code-computed priority, blueprint, Markdown/JSON export) |
| 7 Frontend | Step 9 | DONE (input, progress, similar projects, matrix, evidence, gap map, blueprint, chat, revise, settings) |
| 8 Refinement chat | Step 8/9 | DONE (chat grounded in the analysis, persisted history, revise-and-re-run as a new linked analysis; tested with demo/simulated models) |
| 9 Tests, demo, README | Steps 10-12 | DONE except lint: 101 backend + 12 AI tests, `npm run check`, `npm run e2e`, `scripts/ui-check.py`, `npm run demo`, README |

Test status when last run: `npm run check` all PASS (syntax, 101 backend tests, 12 AI tests, frontend build, 11-step end-to-end in demo mode). Headless Chromium (scripts/ui-check.py) walked form -> analysis -> 8 tabs -> chat -> revise at 1280px and 390px with no console errors and no overflow. A hooks-order crash in the failed-state retry code was found by that browser run and fixed.

### Token optimisation pass (2026-10-17, ~11:50-12:40 IST): steps 1-12 DONE
Measured with `npm run tokens` (offline: real prompt builders + demo data, chars/4, output = budget). Baseline in `docs/token-baseline.json`, latest in `docs/token-report.json`.
Worst case per analysis + blueprint + 4 chat turns: 35,915 -> 23,050 tokens (-36%). Input -19%, output budget -46%. Calls per analysis 13 -> 11.
Demo READMEs are short, so real READMEs should save more on input (cleaning + 5x400 evidence). The biggest real saving, hidden reasoning tokens, can only be seen live: `npm run tokens:live` after a real run.
1. Measurement: usage_log `detail` now stores reasoningTokens, cachedPromptTokens, finishReason; `usage.last24h().byTask`; each analysis carries `result.tokenUsage` (tallyingRouter in pipeline.js); `scripts/token-report.mjs`.
2. Reasoning effort per task (`reasoningEffort` in routing.json, all `low`; env override TASK_<NAME>_REASONING). Sent as `reasoning_effort` to Groq (+ `include_reasoning:false`) and Gemini; never to DeepSeek. A model that 400s on it is retried once without it and remembered. If a reply is empty with finish_reason=length, one retry with 1.5x budget.
3. Comparison prompt: quotes 8-100 chars, reason <=15 words, no per-feature note, <=5 theirFeatures, one-sentence summary. Output 2000 -> 1400.
4. Evidence 7x450 -> 5x400 chars; idea is compacted per field (features are never cut), cap 2400 chars.
5. cleanReadme (backend/src/github/text.js) now also drops fenced code, HTML tags, link URLs, link definitions, bare URL lines and boilerplate sections (install, license, contributing, changelog, sponsors...). Applies to cached READMEs too (cleaning happens on read).
6. compareTop 5 -> 3, plus up to 2 more only if ranking puts them in the "high" band (`compareExtraIfHigh`).
7. Second opinion only when the first overall level is moderate/high; it sees metadata + 3 best passages; output 1200 -> 500.
8. Groq 8K TPM: comparisons/reports stay Gemini-first; every single call now fits well under Groq's 8K (largest ~2.9K).
9. Query planner kept (its synonyms drive recall, cached 7 days) but shrunk: compact idea <=1500 chars, <=4 queries, output 1500 -> 700. Skipping it would need a second GitHub search pass; judged not worth it.
10. Chat: digest 8000 -> 4000 chars (4 repos, 5 gaps); last 4 messages verbatim (answers <=700 chars), older questions folded into one line; replies asked to stay ~150 words; output 1200 -> 800.
11. Prompt order: comparison system prompt is static; idea first, repo evidence last, so the prefix is identical across repos (test added).
Tests: 111 backend (10 new), 12 AI, frontend build, 11-step e2e: all PASS.
Risk to check live: with `low` reasoning and tighter budgets, watch for empty/short answers (finish_reason=length shows in usage_log detail). Raise a task with TASK_<NAME>_REASONING=medium if quality drops.

### UI pass (2026-10-17): steps 13-21 DONE
13. Overview: verdict hero (mark + label + coverage pill), one-line takeaway (never claims uniqueness; "opening" skips crowded gaps), top-3 match cards with 5-dimension meters, top gap link, per-analysis token line; search details collapsed.
14. Progress: stepper (horizontal desktop / vertical phone), progress bar, current step detail, per-step and total elapsed time; skeletons for results and the verdict.
15. `DimStrip` / `LevelMeter` in components/ui.jsx: segments + word, used on Overview and Similar projects.
16. Matrix: tinted cells, sticky feature column, legend, "shared by" mini bars.
17. Gap Map: SVG impact-vs-effort chart with quadrants; numbered points match a new # column; click/Enter opens the row.
18. Streaming chat: `POST /api/analyses/:id/chat/stream` (SSE: delta, reset, done, error). Adapter streams with `stream_options.include_usage` (dropped if a provider rejects it), idle timeout per chunk; router emits `reset` if a retry/fallback starts after text was sent. Client `streamApi` in api.js, Stop button, follow-up chips built from the analysis (no tokens). Old non-stream endpoint kept.
19. Token display: TokenLine on Overview (result.tokenUsage) and "Token use by task" panel on Settings (usage.byTask); routing rules show thinking effort.
20. Polish: form default compareTop 3 (was 5, which undid the token saving), how-it-works panel, Copy as Markdown on Blueprint, readable dimension labels.
21. scripts/ui-check.py (now takes an optional screenshot folder) passes at 1280px and 390px: no console errors, no overflow. Found and fixed one crash (Chat hook order). Streaming verified through the Vite proxy.
Tests: 114 backend (+3 streaming), 12 AI, build, e2e 11/11 all PASS.
Not verified live: streaming against real Groq/Gemini (format per their OpenAI-compatible docs).

### Answer quality + Markdown rendering pass (2026-10-17 ~12:35-13:15 IST)
- Rendering: `frontend/src/components/Markdown.jsx` (react-markdown 10 + remark-gfm 4). `Markdown` for chat answers (headings kept small, lists/nested lists, tables in a scroll box, inline code, code blocks, links open in a new tab, 72ch width, 1.7 line height). `InlineMarkdown` for short model fields (Blueprint, Gap Map rationale/risks, comparison summary, dimension reasons, feature/cell notes): bold/italic/code/links render, block syntax is unwrapped so no raw markers show. Raw HTML is never rendered. Verbatim README quotes are deliberately left verbatim (evidence).
- Prompt: chat SYSTEM rewritten (direct answer first; ground in named repos/gap ids; label **Verified** / **Inference** / **Recommendation**; say what the analysis does not show; numbered build steps + dependencies + failure cases + acceptance criteria for how-to; rank by priority/impact/effort; default structure used only when it helps; <120 words simple, <400 how-to). Same prompt for every provider.
- Context: compared repos now carry [verified comparison]/[retrieval only], their-only features, and 2 quote-checked passages for the 2 closest; gaps carry impact/effort/feasibility. Digest 4000 -> 5200 chars. Chat budget: input 3000 -> 3800, output 800 -> 1200 (token report: worst case 23,050 -> 26,665, still -26% vs the original baseline).
- Robustness: `backend/src/analysis/respond.js` cleans every answer (leaked <think> blocks, whole-answer ```markdown fences, blank-line runs); answers cut at the output limit get a visible note; an answer that is empty after cleaning returns the existing empty_reply error (also over the stream). Router results now carry finishReason. Routing, providers and fallback unchanged.
- Demo chat reply is now Markdown-rich (labelled simulated) so rendering can be checked offline.
- Tests: 118 backend (+4: cleanup, chat fallback + identical system prompt across providers, cut-off/empty answers, richer context); ui-check.py now asserts headings/bold/nested list/ordered list/table/code elements, no raw markers, Stop button while streaming, suggestions after. Inline fields checked with a browser intercept test (scratch script). npm run check all PASS.
- Not verified: real Groq/Gemini/DeepSeek answers following the new prompt (no live keys in the build sandbox). Bundle grew 292 kB -> 473 kB (88 -> 143 kB gzip) because of the Markdown libraries.

### Verified vs NOT verified (be honest in any summary)
- Verified by automated tests with simulated transports: retries, fallback, circuit breaker, error classification, budgets, caching, dedupe, coverage reporting, secret redaction, CORS, validation, rate limiting of endpoints.
- Verified live in the build sandbox: backend and AI service start, health endpoint, Vite proxy, settings page renders with real data, failure paths (GitHub returned a rate-limit/403, correctly reported as a typed error with honest coverage).
- NOT verified live: any successful GitHub search, any Groq/Gemini/DeepSeek call. The sandbox blocks egress to those hosts (CONNECT 403) and restricts GitHub search. The user must run `npm run smoke` on their machine. Endpoints and parameters come from official docs (see docs/PROVIDERS.md), not from live calls.
- UI was inspected through headless screenshots of the settings page only.

### Decisions made during Phases 8-9
- Chat: context digest (idea, assessment, compared projects, top gaps, blueprint) is fenced as untrusted and capped at 8000 chars; last 8 messages kept; nothing is stored if the model call fails so the user can resend.
- Revise saves a NEW project + analysis (`revisionOf`), never mutating the original; unchanged searches/answers hit cache.
- Failed analysis: 'Run again' re-posts the same project and options.
- `npm run check` = syntax + tests + build + e2e; e2e starts its own demo backend (port 3999) and tolerates the AI service being down.

### Decisions made during Phases 4-7
- Embeddings: `EmbedderManager` loads sentence-transformers lazily on first /rank call; on any failure it falls back to a deterministic hashing embedder and says so (`/health` embeddings=false, `method.note` FALLBACK). Embedding cache: SQLite in `ai-service/.cache`, keyed by sha256(backend|model|text).
- Hybrid score = semantic + idf keyword overlap + stack metadata (weights differ for fallback). It is a relative ranking signal; bands low/moderate/high use heuristic, uncalibrated thresholds (stated in the response).
- Analysis runs in the background (`POST /api/analyses` returns 202; UI polls `GET /api/analyses/:id`); each stage is persisted; restart marks running analyses failed("interrupted").
- Evidence enforcement: model must cite evidence ids with verbatim quotes; unverifiable moderate/high claims become "unknown", unverifiable "both" feature claims become "uncertain", their-features without a quote are dropped. "low"/"only mine" are allowed without quotes but labelled as absence-of-evidence.
- Only the closest match gets a blind second opinion (validation task on a different provider); disagreements are shown, not averaged.
- Differentiation assessment (close_match_found / partial_overlap / no_close_match_found / undetermined) is separate from search coverage (good/partial/limited). Wording never says "unique".
- Gaps: deterministic gaps from the matrix (open_space, crowded, missing_in_mine from close matches only) + model rationale/ratings + at most 3 model-found gaps that need a verified quote. priority = impact x feasibility / effort / 2.5, computed by code.
- DEMO_MODE (`npm run demo`): in-memory DB, fictional repos, canned model answers derived from the real prompt text; UI shows demo banners. Never mixes with real cache.
- Bug found by tests: export crashed for non-compared candidates (fixed).

### Decisions made during Phases 1-3
- GitHub token env var is `WORKSPACE_GITHUB_TOKEN` (NOT `GITHUB_TOKEN`). Reason: the sandbox had an unrelated ambient GITHUB_TOKEN that the app silently picked up; the same could happen on the user's PC. Regression test in `backend/tests/config.test.js`.
- SQLite via Node built-in `node:sqlite` (Node >= 22.13), no native build needed on Windows. Run Node with `--disable-warning=ExperimentalWarning`.
- Tests use the built-in Node test runner; no extra test dependencies.
- All three providers use the OpenAI-compatible chat-completions format; one base adapter + per-provider subclasses for 429 interpretation.
- Gemini JSON mode is prompt-based (`supportsJsonMode:false`) until a live call proves `response_format` works.
- DeepSeek off by default; fallback use needs `DEEPSEEK_ENABLED=true` AND `ALLOW_PAID_FALLBACK=true`.
- Circuit breaker is updated once per provider per request (after its retries), not per attempt.
- Timeouts are never retried on the same provider (the call may have succeeded).
- Query plan: planned queries always run before optional relaxed retries; product name is excluded from searches; singular/plural duplicates are dropped.
- Health checks never spend GitHub quota; `/rate_limit` is only called from the explicit "Check limits now" button because the docs reviewed do not say whether it is free.

### Known gaps / next actions
1. User runs `npm run setup`, fills `.env`, runs `npm run dev` then `npm run smoke` and reports the output.
2. (Phase 4 done) `npm run setup` also tries `requirements-semantic.txt` (sentence-transformers + torch, large). First analysis downloads the ~90 MB model; verify `/health` shows embeddings=true afterwards. Original note: keep `capabilities` in `/health` truthful.
3. No linting configured yet (Step 2 item skipped deliberately for time).
4. Only metadata + README are fetched for repositories (no source files yet); user-uploaded proposal files not supported yet.
5. (Done in Phase 5) Evidence-citation enforcement and cross-model disagreement flagging.
6. NOT done (deliberate cuts): ESLint config, user-uploaded proposal files, GitHub source-file reading (only metadata + README), external adapters beyond GitHub (papers, products), chat does not edit the idea itself (user applies changes via Revise).
7. Live paths still unverified: real GitHub search, real Groq/Gemini/DeepSeek, real sentence-transformers model. Run `npm run smoke` and a real analysis, then report output.

## Status Legend
- [ ] Not started
- [~] In progress
- [x] Done

---

## Step 0: Requirements Gathering
- [~] Collect detailed specifications from the user (inputs, outputs, scope, users, constraints)
- [ ] Confirm the three LLM providers, model names, and API access available to the user (required by the multi-LLM routing spec)
- [ ] Confirm the tech stack preferences (frontend, backend, database, hosting)
- [ ] Confirm the demo/evaluation criteria for the hackathon
- [ ] Freeze the requirements document

## Step 1: Scope and Architecture Design  (DONE)
- [x] Define the end-to-end user flow (submit proposal -> search -> compare -> explain -> recommend)
- [x] Choose the system architecture (frontend, backend API, ingestion workers, storage, cache)
- [~] Define the data model: tables exist for cache, usage_log, projects. Tables for embeddings, comparisons, reports, chat are added in their phases
- [x] Define the similarity pipeline stages and which stages use LLMs (query_planning, repo_comparison, final_report, chat, validation; see backend/config/routing.json)
- [x] Document the architecture in this file

## Step 2: Environment and Project Setup  (DONE, linting skipped)
- [x] Initialize repository structure (backend, frontend, ai-service, scripts, docs)
- [x] Create `.env.example` with placeholder values only
- [~] Dependency management done (package.json x3, requirements.txt, setup script); linting NOT set up
- [x] Set up structured logging with secret redaction (backend/src/logger.js)

## Step 3: Data Ingestion  (DONE except files; live GitHub unverified)
- [~] Accept user project proposals: text fields done (POST /api/discovery/search, saved to SQLite before any external call); file upload NOT done
- [~] Search and fetch relevant GitHub repositories: metadata + README done; key source files NOT done
- [x] Cache repository metadata and fetched content (memory + SQLite, ETag revalidation, stale fallback)
- [x] Handle GitHub rate limits and failures (serial queue, search spacing, quota floor, secondary-limit backoff, honest coverage report)

## Step 4: Similarity Detection Engine  (DONE; real model unverified here)
- [x] Embeddings with caching (ai-service/app/embedding.py, embcache.py; lazy sentence-transformers + labelled hashing fallback)
- [x] Hybrid ranking: semantic + keyword + metadata (ai-service/app/ranking.py), /rank endpoint
- [x] Evidence passages and per-feature best matches returned with chunk ids
- [~] FAISS skipped on purpose: numpy matrix products are exact and fast at this scale (<=40 candidates x ~25 chunks)
- [x] Truthful /health capabilities; tests with a fake semantic embedder

## Step 5: Feature Overlap and Innovation Gap Analysis  (DONE; simulated-model tests only)
- [x] Structured comparison per repo: five dimensions, feature statuses, implementation documented/planned/unknown, their-only features (backend/src/analysis/compare.js)
- [x] Overlap matrix (assess.js buildMatrix) and gap derivation (gaps.js)
- [x] Gap Map with rubric and code-computed priority; sortable in UI
- [x] Differentiation assessment separate from search coverage

## Step 6: Multi-LLM Routing Module  (DONE except evidence enforcement; live calls unverified)
Reference: attached spec "Multi-LLM Routing Architecture"
- [x] Confirm provider names and API access with the user (Groq, Gemini, DeepSeek-optional; OpenAI dropped)
- [x] Build provider adapters (backend/src/llm/adapters.js)
- [x] Build the central router with configurable task-to-model assignments (backend/config/routing.json + env overrides)
- [x] Implement retries, timeouts, circuit breaker, and fallback rules
- [x] Implement usage tracking (task, provider, model, latency, tokens real or estimated, errors; metadata only)
- [~] Evidence and hallucination controls: prompt-injection fencing, security guard on every request, "unknown" rule, model queries sanitized as suggestions DONE. Citation enforcement and disagreement flagging pending (Steps 5 and 7)

## Step 7: Explanation and Recommendation Generation  (DONE)
- [x] Explanations grounded in retrieved evidence (quote + source link per claim)
- [x] Recommendations: gap improvements and blueprint (blueprint.js), template fallback when no model
- [x] Claims must reference retrieved sources (evidence.js verifyRefs; unsupported claims downgraded)
- [x] Disagreement flagged via blind second opinion on a different provider

## Step 8: Backend API  (DONE)
- [x] Endpoints: POST /api/analyses (202), GET /api/analyses/:id, GET /api/projects/:id/analyses, POST /api/analyses/:id/blueprint, GET /api/analyses/:id/export?format=md|json
- [x] Input validation (zod) and typed errors
- [x] Settings endpoint (GET /api/settings, POST /api/settings/test-provider, POST /api/settings/github/refresh, GET /api/health; never keys)
- [x] Chat endpoints (GET/POST /api/analyses/:id/chat) and POST /api/analyses/:id/revise

## Step 9: Frontend Application  (DONE)
- [x] Proposal submission page (validation, example loader, draft saved locally, recents)
- [x] Results: overview, similar projects, feature overlap matrix with quotes, evidence explorer, gap map, blueprint, exports
- [x] Interactive chat (Ask and refine) and Revise idea tab
- [x] Settings page (providers, models, routing chains, GitHub quota, recent requests)
- [x] Error states with preserved input; progress view; demo/live labels. Retry for a failed analysis = back to form (cached)

## Step 10: Testing
- [x] Unit tests for similarity scoring (ai-service) and routing logic
- [x] Tests for provider failures, rate limits, invalid responses, missing keys (backend/tests/llm-router.test.js)
- [x] Tests for fallback behavior and all-providers-unavailable scenario
- [x] End-to-end test of the main flow (scripts/e2e.mjs, scripts/ui-check.py)

## Step 11: Polish and Demo Preparation
- [x] Improve UI design and usability (verified by screenshots at two widths)
- [x] Sample proposal + demo mode (`npm run demo`, CropGuard example)
- [x] README (setup, configuration, architecture, limitations)

## Step 12: Final Review and Submission
- [~] Verify all requirements from Step 0 are met: all built; live-provider behaviour unverified until the user runs smoke + a real analysis
- [x] Verify no secrets are exposed in code, logs, or the browser (redaction tests; repo grep for key patterns clean)
- [x] Demo notes: README 'Using it' + `npm run demo`

---

## Progress Log
- 2026-10-17 10:15-10:45 IST: Phases 1-3 built and tested (see CURRENT STATE at top).
- 2026-10-17 (later): Phases 4-7 built. 98 backend + 12 AI tests pass. Full flow verified in DEMO MODE with headless Chromium. Live GitHub/LLM/model paths still unverified.
- Step 0 started: detailed questions sent to the user (23 questions, sections 1–6).
- Master build brief received (Innovation Intelligence Workspace). Recorded in Requirements below. Coding has NOT started; the brief's own Phase Zero asks for environment inspection first, and the user asked to plan before coding.

## User answers received (10:08, 17 Oct 2026)
- Machine: Node.js v24.15.0, Python 3.11.9 (Windows PowerShell). GPU reported as sufficient.
- Local LLM: NOT wanted. Use hosted provider APIs: OpenAI, Groq, Gemini (user-supplied keys).
- GitHub: personal access token available, but rate-limited. Build a cache-first design to conserve calls.
- Deadline: 7 hours from 10:08 (about 17:08). Scope must be cut to P0 first.

## Decisions (10:10, 17 Oct 2026)
1. Provider set: Groq, Gemini, and DeepSeek. OpenAI is dropped (not free). DeepSeek is also usually pay-as-you-go, so it is disabled by default and only used if the user sets a spend cap and key. Free-tier limits for Groq and Gemini must be verified at build time.
2. Embeddings: local sentence-transformers model (user choice b). Model download ~90 MB, to be fetched in Step 4 with user notice first.
3. Scope: build up to P1 (includes feature-overlap matrix, Gap Map sorting, blueprint export, SQLite persistence, professional error states, report export, demo mode). P2 is cut.
4. Deadline: about 17:08 today.

## Step 0 status: DONE (requirements frozen with the decisions above).

## Step 1: Architecture summary (in progress)
- Frontend: React + Vite + Tailwind, port 5173.
- Node/Express backend: port 3001. Owns sessions, GitHub calls, cache, SQLite, LLM routing (Groq → Gemini → DeepSeek fallback), and calls the Python service.
- Python/FastAPI service: port 8000. Owns the sentence-transformers embeddings, FAISS (or numpy fallback), ranking, and feature-extraction prompts.
- SQLite: projects, repo cache, embeddings cache, analysis results, chat history, usage logs.
- Cache-first GitHub use: search results and READMEs cached by query hash with TTL; the token is used only on cache miss.
- Demo mode: precomputed crop-disease example, clearly labelled.

## Development phases (proposed 10:13, awaiting user "yes" before coding)
1. 10:15–10:45 Scaffold: Vite React, Express, FastAPI, health endpoints, `.env.example`, `.gitignore`, one-command start.
2. 10:45–11:45 GitHub discovery: multi-query search, dedupe, SQLite cache, rate-limit handling, README fetch with cache.
3. 11:45–12:45 LLM router: Groq primary, Gemini fallback, DeepSeek optional; retries, timeouts, circuit breaker, error classes, usage logs.
4. 12:45–13:45 Embeddings and ranking: sentence-transformers (download after user confirms), embedding cache, hybrid scoring.
5. 13:45–14:45 Analysis: structured extraction, five similarity dimensions (qualitative), overlap matrix data, evidence links, coverage vs differentiation indicators.
6. 14:45–15:30 Innovation Gap Map (sortable), blueprint generation, export.
7. 15:30–16:15 Frontend: input, progress, results, matrix, Gap Map, blueprint, settings/health, error states.
8. 16:15–16:45 Refinement chat with persisted context, partial re-analysis, save revised concept.
9. 16:45–17:05 Tests, demo mode, README, end-to-end run.
- Checkpoint 16:30: cut any P1 item not working, record in plan.
- Needed from user: `.env` keys before Phase 3 testing; model-download approval before Phase 4.

## Storage decision (10:12, 17 Oct 2026)
- User offered Docker with Postgres and Redis. Decision: keep SQLite only. Reasons: single-user local app, no concurrent write load, no Redis needed because the Node process holds an in-memory cache and SQLite stores persistent cache entries. Postgres and Redis add Docker setup risk on Windows with a 7-hour deadline.
- Docker is optional and not used by the core app. Revisit only if the app is deployed for multiple users.

## Open Questions (Step 0)
Still unanswered from the 23-question list:
- Q9–Q12: LLM provider names, models, free vs paid, embedding model, hackathon approval (blocks Step 6).
- Q13–Q17: frontend/backend preference (brief says React+Vite and Node/Express plus Python/FastAPI, so treat as decided), database (brief says SQLite), hosting (brief says local Windows).
- Q18–Q23: judging criteria, deadline, required deliverables, restrictions, must-have scope.

Blocking items specific to the master brief:
1. Local machine facts (GPU model, VRAM, installed Ollama and models, Node/Python versions). Must be checked on the user's Windows PC, since the tool sandbox is not that machine.
2. Whether a GitHub personal access token will be provided (optional).
3. Whether to use the brief's "Innovation Intelligence Workspace" scope (full 9-screen app) or the narrower PS-5 scope. Brief says full product, with P0/P1/P2 priorities.
4. Confirmation before downloading any local LLM model (size to be disclosed first).

## Requirements (from the master build brief)
- Product: Innovation Intelligence Workspace. Five questions: similar projects, feature overlap, external solutions, differentiation with evidence, improvement path.
- Workflow: enter idea → discover projects → inspect similarities → innovation gaps → AI refinement chat → export blueprint.
- Stack: React + Vite + Tailwind (frontend); Node.js + Express (app backend); Python + FastAPI (AI service); SQLite (storage); sentence-transformers (embeddings, local); FAISS or simpler local vector search; Ollama (preferred local LLM).
- Platform: Windows, local deployment, budget ₹0, no paid API required. Hardware: NVIDIA RTX, 16 GB+ RAM, VRAM unknown.
- Inputs: project name, description, problem, target users, features, optional stack, optional public GitHub URL.
- Discovery: GitHub search first (multi-query, metadata, README, pagination and rate limits respected); optional external adapters (papers, products, articles) with no scraping against terms.
- Analysis: structured feature extraction; separate verified vs inferred; implementation status "unknown" when unsupported; similarity broken into problem, users, features, technical approach, overall (qualitative low/moderate/high); overlap matrix.
- Innovation Gap Map: gap, evidence, user impact, proposed improvement, impact, effort, feasibility, risks; sortable; transparent rubric.
- Blueprint: refined problem, audience, value proposition, differentiators, MVP, architecture, data sources, milestones, risks, metrics, postponed features; exportable.
- Conversation: multi-turn with stored project context; minimal re-analysis when one feature changes.
- Honesty: never claim 100% unique; separate "differentiation" from "search coverage" indicators.
- Security: env-var secrets, `.env.example`, `.gitignore`, URL validation, never execute repo code, treat retrieved text as untrusted, timeouts, bounded prompts.
- Testing: automated tests for critical functions; run the app; no fake success; labelled demo mode.
- Deliverables: code, README with Windows setup, one-command start, tests, architecture note, limitations, demo script, 3-minute presentation script.

## Constraint from attached routing spec
- Do not guess providers. Do not build fake integrations. Provider adapters must be configurable.

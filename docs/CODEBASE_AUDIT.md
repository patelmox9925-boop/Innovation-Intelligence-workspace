# Codebase Audit (Phase 0 baseline)

Date: 2026-12-19 · Commit audited: `f89be55` (main, clean tree) · Auditor: Claude Code (Opus 5.5)

## Environment detected
| Tool | Version |
|---|---|
| Node.js / npm | 26.15.0 / 11.21.3 |
| Python | 3.14.10 (venv at `ai-service/.venv`, created with uv 0.13.14) |
| Git | 2.56.1 |
| Ollama | client 0.40.8 installed, **server not running** |
| `.env` | **absent**, so no GitHub token or LLM keys are configured and every live test was skipped |
| sentence-transformers / torch | **not installed** (optional; large download; Python 3.14 wheel availability unverified) |

## Architecture (verified from source)
- **frontend/**: React 19, Vite 8, Tailwind 4, react-markdown with remark-gfm. A single-page app with Overview, Candidates, Matrix, Evidence, GapMap, Blueprint, Chat, Revise and Settings views. `/api` is proxied to the backend in dev. The production bundle is 473 kB (142 kB gzip).
- **backend/**: Express 5, zod 4, built-in `node:sqlite`, about 2.9k lines.
  - `github/`: client with a serial queue, ETag, cache and rate-limit headers; discovery; rule-based and LLM query planner.
  - `llm/`: OpenAI-compatible adapters (Groq, Gemini, DeepSeek), router with per-task routes, circuit breaker, local limiter and prompt-safety delimiters.
  - `analysis/`: pipeline (discovery → ranking → comparison → assessment → gaps), quote-verified evidence, blueprint, grounded chat (SSE), revise-as-new-version, MD/JSON export.
  - `demo.js`: fake GitHub transport and canned router. Demo results are labelled and use an in-memory DB.
- **ai-service/**: FastAPI with `/health` and `/rank`. Hybrid ranking uses sentence-transformers when available, otherwise a **labelled** hashing/lexical fallback. Includes an embedding cache.
- **DB tables**: `cache`, `usage_log`, `projects`, `analyses` (JSON blob), `chat_messages`. Tables are created with `CREATE TABLE IF NOT EXISTS`. There is no migration framework and no foreign keys between tables.

## Baseline test results (actual)
| Command | Result |
|---|---|
| `npm run check` | **PASS** overall in 15 s |
| ├ JS syntax | PASS |
| ├ backend `node --test` | **118/118 pass** |
| ├ AI service pytest | **12/12 pass** (1 Starlette/httpx deprecation warning) |
| ├ frontend build | PASS |
| └ e2e (demo mode) | **11/11 steps pass** |
| `npm run tokens` (offline estimate) | 11 calls; 12,865 input + 13,800 output budget; worst case 26,665 tokens for an analysis, a blueprint and 4 chats (baseline file: 35,915). Chat input is +20% vs the baseline file. |
| `npm run smoke`, `tokens:live` | **SKIPPED**: no `.env` or keys |
| `scripts/ui-check.py` (Playwright) | **SKIPPED**: Playwright not installed |
| Live GitHub, live LLM, real embedding model | **UNVERIFIED** (never verified in any recorded run) |
| `npm audit` | backend: 1 **high** (body-parser 2.0.0–2.3.0, DoS); frontend: 1 **critical** (vite 8.3.0–8.3.6 dev-server RCE). Non-forced fixes are available. |

Response times and quality measurements: none exist yet. Only offline token estimates (chars/4) have been recorded.

## Existing working features (offline-verified)
Discovery pipeline with coverage reporting, hybrid ranking with a labelled fallback, quote-verified comparison, matrix, Gap Map with computed priority, blueprint, grounded chat with streaming, revise and re-run, MD/JSON export, settings/health without secrets, demo mode with banners, paid DeepSeek off by default (`ALLOW_PAID_FALLBACK=false`), secret redaction in the logger, and request bodies kept out of logs.

## Issues

### P0: blockers (security, conformance or functionality)
| # | Issue | Location |
|---|---|---|
| P0-1 | **No Open Agentic Web integration at all**: no `agent-manifest.json`, network definition, `links.json`, browser runtime or `website_*` actions. | entire repo |
| P0-2 | **No authentication or authorization.** Any client with an analysis UUID can read, chat, export, blueprint or revise it. There is no user ownership, so no isolation between users. | `backend/src/app.js` |
| P0-3 | **No trial or quota ledger.** Anyone can trigger publisher-funded LLM calls, limited only by per-IP rate limits. | `app.js` |
| P0-4 | `/api/settings`, `/api/settings/test-provider` and `/api/settings/github/refresh` are **public**. They expose usage, recent requests and provider configuration, and let anyone spend quota. Fine on localhost, unsafe if public. | `app.js:85-110` |
| P0-5 | **No deployment configuration.** There is no public URL, and SQLite would sit on ephemeral disk. HTTPS is required by the spec and checker. | n/a |
| P0-6 | **Vite critical advisory** (dev server RCE when network-exposed) and **body-parser high** (DoS). | lockfiles |

### P1: reliability, efficiency, security hardening
| # | Issue | Location |
|---|---|---|
| P1-1 | No security headers (CSP, HSTS, Referrer-Policy, Permissions-Policy, X-Content-Type-Options). | `app.js` |
| P1-2 | `trust proxy=false`: behind a hosting proxy, every user shares one rate-limit bucket (`req.ip`). | `app.js:58` |
| P1-3 | Rate-limiter `hits` Map is never pruned, so memory grows with unique IPs. | `middleware.js` |
| P1-4 | No migration system or schema version. The analysis document is stored as an unindexed JSON blob, and there is no FK from `chat_messages` or `analyses` to `projects`. | `db.js`, `analysis/store.js` |
| P1-5 | Concurrency cap (`running.size >= 2`) and job state live only in process memory, so there is no persistent queue. | `app.js` |
| P1-6 | No cancellation endpoint for a running analysis. The UI cannot cancel. | `app.js`, `pipeline.js` |
| P1-7 | Shared public repository intelligence (chunks, features, embeddings by content hash) is not modelled. The cache holds raw API responses only, so extraction is repeated per analysis. | `cache.js` |
| P1-8 | No OpenRouter or Ollama adapters. The model registry has no prices, context windows or free-tier flags. Model IDs are dated 2026-10-17 and need re-verification. | `routing.json`, `adapters.js` |
| P1-9 | Semantic model is not installed or verified on Python 3.14. The service runs in lexical-fallback mode (labelled). | `ai-service` |
| P1-10 | Chat prompt input has grown 20% over the recorded baseline. | `analysis/chat.js` |

### P2: maintainability and UX
- The frontend stores drafts and recent analysis IDs in `localStorage` (no secrets). This is acceptable but should be documented in the privacy page.
- No linter or formatter is configured (earlier plan notes "lint not done").
- No privacy page, no account or data deletion, no admin dashboard (operational data sits in the public settings page).
- `project_plan.md` (30 kB) duplicates state that now moves to `PROJECT_STATE.md`.
- `README.md` says "Node 22.13 / you have 24", which is outdated (the machine runs 26).
- Markdown renderer: react-markdown without `rehype-raw`, so raw HTML is not rendered (safe). Links open with `noopener noreferrer`. The `javascript:` URL transform relies on react-markdown's default `urlTransform`, which should be confirmed in Phase 10.

### P3: optional
Local LLM worker via Ollama (installed but not running), adaptive routing, an A2A agent card.

## Components to retain / refactor / replace
- **Retain**: GitHub client (rate limits, ETag, serial queue), LLM router, circuit breaker and adapters, evidence verification, assessment wording, demo mode, test suites, scripts.
- **Refactor**: `app.js` (add auth/ownership middleware, split routers), DB layer (versioned migrations, FKs, user tables), cache (L1 bounded plus public repository intelligence tables), settings (split public health from admin), routing registry (add capability, price and free-tier fields).
- **Add**: official agentify runtime with the manifest, network and action bridge; auth (Google OAuth); trial ledger; BYOK through the runtime; security headers; deployment.
- **Replace**: nothing wholesale is justified.

## Hackathon gaps (summary; detail in `docs/HACKATHON_COMPLIANCE.md`)
All of spec §3.3 public files are missing: no browser runtime, no BYOK chat, no HTTPS deployment, no conformance run. Rules were read from `docs/HACKATHON_RULES_SOURCE.md` (an entrant summary that ends mid-§9.2). Applicable spec: Profile 0.2 (identical to 0.3 apart from editorial fixes). Deadline 2027-01-11 08:00 PT, which is 23 days after the audit date. Because the project predates the submission period, the improvements made during the period must be documented.

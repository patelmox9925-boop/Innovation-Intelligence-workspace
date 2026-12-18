# Architecture Decisions (concise log)

| Date | ID | Decision | Reason |
|---|---|---|---|
| 2026-12-19 | D1 | Keep the existing stack (React/Vite, Express 5, node:sqlite, FastAPI). No rewrite. | All 141 offline tests pass and the architecture fits the scope. |
| 2026-12-19 | D2 | `PROJECT_STATE.md` replaces `project_plan.md` as the resume point. The old file is kept for history. | One concise source of truth for continuation. |
| 2026-12-19 | D3 | Optional semantic deps (torch) are not installed during the audit. | Large download; Python 3.14 compatibility unverified; evaluated in Phase 4. |
| 2026-12-19 | D5 | Target spec MVP Profile 0.2 (the version at the submission start). It is normatively identical to 0.3. Use the **current** runtime and checker. | Rules bind the spec at the period start. The checker did not exist then, and judges use the current tooling. |
| 2026-12-19 | D4 | The official agentic-web repo is read from a scratch clone, not vendored, until Phase 2 copies the runtime unchanged. | Keeps untrusted external code out of the repo until it is needed. |

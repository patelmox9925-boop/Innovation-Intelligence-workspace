# Innovation Intelligence Workspace

An AI-powered platform that compares a project idea with existing GitHub projects, explains the overlap with evidence,
and suggests ways to make the idea more distinctive.

**Status: all 9 phases are built.** GitHub discovery, multi-LLM router, embeddings and ranking, evidence-checked comparison, overlap matrix, Innovation Gap Map,
blueprint, refinement chat, revise-and-re-run, export, demo mode and checks. Live GitHub, live model calls and the real embedding model are not yet verified
by the builder (see Honest limitations). `project_plan.md` has the full record.

**Try it without keys:** `npm run demo` starts everything with simulated GitHub and model answers (fictional repositories, clearly labelled).

## What works today

- **GitHub discovery**: builds several search queries from your idea, searches GitHub, removes duplicates, ranks candidates,
  fetches READMEs, and reports honestly what was and was not searched (coverage). Cache-first, so your token is spent only on misses.
- **Multi-LLM router**: Groq, Gemini and (optionally, paid) DeepSeek behind one router with per-task routing, bounded retries,
  circuit breakers, fallbacks, token/request budgets and usage tracking.
- **Analysis**: ranks candidates by meaning (local sentence-transformers model, or a labelled lexical fallback), has a language model compare the closest ones,
  and keeps only claims backed by a quote that really appears in the README text. Unsupported claims become "unknown".
- **Feature overlap matrix, evidence explorer, Innovation Gap Map, blueprint**, with Markdown/JSON export.
- **Honest assessment**: "differentiation" (what the compared projects showed) is kept separate from "search coverage" (how much was searched). It never says an idea is unique.
- **Ask and refine**: a chat that answers only from the analysis, and a Revise tab that saves an edited idea as a new version and re-runs it (cached parts are free).
- **Settings page**: providers, models, routing rules, GitHub quota, and recent requests. Never shows a key.

## Requirements (Windows)

- Node.js 22.13 or newer (you have 24.x, which is fine)
- Python 3.10 or newer (you have 3.11, which is fine)

## Setup

```powershell
cd innovation-workspace
npm run setup
```

This installs the backend and frontend packages, creates `ai-service\.venv`, installs the Python packages and creates `.env`
from `.env.example`. If `python` is not found on your PATH the script also tries `py`.

Open `.env` in a text editor and fill in **your own** keys. Never paste keys into chat or commit them:

| Variable | Needed? | Notes |
|---|---|---|
| `WORKSPACE_GITHUB_TOKEN` | Recommended | No scopes needed (public data). Deliberately not named `GITHUB_TOKEN` so a token set for other tools is never picked up by accident |
| `EMBEDDING_BACKEND` | Optional | `auto` (default: semantic model if it can load, else fallback) or `hashing` |
| `GROQ_API_KEY` | One of Groq/Gemini | Free tier, small token limits |
| `GEMINI_API_KEY` | One of Groq/Gemini | Set `GEMINI_RPM/TPM/RPD` to your project's real limits |
| `DEEPSEEK_API_KEY` + `DEEPSEEK_ENABLED=true` | Optional | Pay-as-you-go. Off by default. Fallback use also needs `ALLOW_PAID_FALLBACK=true` |

## Run

```powershell
npm run dev
```

Starts the backend (http://localhost:3001), the AI service (http://localhost:8000) and the frontend (http://localhost:5173).
Open http://localhost:5173.

## Check that your keys and GitHub really work

With `npm run dev` running, in a second terminal:

```powershell
npm run smoke
```

It sends one tiny request per configured provider, reads your GitHub limits (1 request), runs one small discovery search,
and repeats it to prove the cache works. It never prints a key.

## Token use
The Overview shows the tokens each analysis used; Settings shows tokens per task for the last 24 hours. Chat answers stream in as they are written.
`npm run tokens` prints the tokens one analysis sends to the models, task by task, and compares them with `docs/token-baseline.json`.
`npm run tokens:live` shows the real numbers from your own runs (last 24 h), including hidden reasoning tokens when the provider reports them.
Each task's reasoning effort and output budget live in `backend/config/routing.json`.

## Demo mode (no keys, no network)

```powershell
npm run demo
```

Uses fictional repositories and canned model answers, with banners everywhere so it can never be mistaken for real results. Good for rehearsing the presentation.

## Tests

```powershell
npm run check    # syntax, backend tests, AI tests, frontend build, end-to-end flow in demo mode
npm run e2e      # just the end-to-end flow (starts its own demo backend on port 3999)
```

Optional browser check of the real UI (needs `pip install playwright` and `playwright install chromium`, with `npm run demo` running): `python scripts/ui-check.py`.

```powershell
npm test         # backend (Node test runner)
npm run test:ai  # Python service (pytest)
```

## Using it

1. **Analyze**: describe the idea and list its key features, one per line. 2. Watch the progress; results fill in as steps finish.
3. **Overview** shows differentiation and search coverage side by side. **Evidence** shows the quote behind each claim.
4. **Innovation gaps**: tick the gaps you care about, then generate the **Blueprint**. 5. **Ask and refine** to discuss; **Revise idea** to test a change.
6. Export Markdown or JSON from the top right.

## Layout

```
backend/      Node + Express API, GitHub client, LLM router, SQLite (built-in node:sqlite)
  config/routing.json   which provider/model handles which task (edit this, or use env overrides)
  src/github/           client (rate limits, ETag, cache), discovery, query planner
  src/llm/              adapters, router, circuit breaker, local rate limiter, prompt safety
  src/analysis/         pipeline, comparison + evidence verification, assessment, gaps, blueprint, store
  src/demo*.js          demo mode (fictional data)
ai-service/   Python FastAPI service: embeddings, embedding cache, hybrid ranking
  requirements-semantic.txt   optional sentence-transformers (large); without it a labelled lexical fallback is used
frontend/     React + Vite + Tailwind
scripts/      setup, dev, smoke test
docs/PROVIDERS.md       provider facts verified from official docs, with dates
project_plan.md         step-by-step plan with progress
```

## Honest limitations

- The first analysis downloads the ~90 MB embedding model (needs internet and `sentence-transformers`, installed by `npm run setup` if possible). Check Settings or `/health`: `embeddings: true` means the real model is in use.
- Similarity bands (low / moderate / high) use heuristic thresholds that are not calibrated against labelled data.
- A second model double-checks only the closest match, to protect free-tier quota.

- GitHub search is keyword-based and indexed: it does not cover every repository. Finding nothing never proves an idea is unique.
- Free-tier limits change. Groq's is only 8,000 tokens per minute, so prompts are kept small. Gemini's are not published.
- In the build environment used so far, calls to GitHub, Groq, Gemini, DeepSeek and the model host were blocked by network policy, so those live paths
  were tested with simulated transports only (and the UI with demo mode). `npm run smoke` and a first real analysis are the first real checks.

## Troubleshooting

- **`node:sqlite` error**: update Node to 22.13 or newer.
- **Port already in use**: stop the other process or change `PORT` / `AI_PORT`.
- **A harmless `httpx` deprecation warning** appears in the Python tests with the newest Starlette. It does not affect behaviour.
- **GitHub says rate limit with 0 remaining**: add `WORKSPACE_GITHUB_TOKEN`, or wait for the reset time shown on the Settings page.

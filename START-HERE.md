# Start here

Needs: **Node.js 22.13+** (you have 24) and **Python 3.10+** (you have 3.11).

## Windows: double-click
1. Unzip anywhere (a path without special characters is safest).
2. Double-click **`start.bat`**. The first run installs everything (a few minutes, about 90 MB extra for the semantic model).
3. When it pauses, open **`.env`** in Notepad and add your keys:
   - `GROQ_API_KEY` and/or `GEMINI_API_KEY` (at least one, both free tier)
   - `WORKSPACE_GITHUB_TOKEN` (recommended, no scopes needed)
4. Press a key. The browser opens http://localhost:5173.

No keys yet? Double-click **`start-demo.bat`**: fictional data, no network, everything clickable.

## Or from a terminal
```powershell
npm run setup     # once
npm run dev       # real mode   (or: npm run demo)
npm run smoke     # in a second terminal: checks your keys and GitHub really work
```

## Useful
- `npm run check`  all offline tests (backend, AI service, build, end-to-end)
- `npm run tokens` token use per analysis vs the baseline; `npm run tokens:live` real numbers from your runs
- Settings page in the app: service health, provider tests, token use by task

What changed in this version: see `project_plan.md` (sections "Token optimisation pass" and "UI pass").

@echo off
REM Double-click to run. First run installs everything (a few minutes), later runs start straight away.
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js 22.13+ is required: https://nodejs.org & pause & exit /b 1)
if not exist "backend\node_modules" goto setup
if not exist "frontend\node_modules" goto setup
if not exist "ai-service\.venv" goto setup
goto run
:setup
echo First run: installing dependencies...
call npm run setup || (echo Setup failed. See the messages above. & pause & exit /b 1)
echo.
echo Add your keys to .env (GROQ_API_KEY and/or GEMINI_API_KEY, WORKSPACE_GITHUB_TOKEN), then press a key.
echo No keys yet? Close this window and double-click start-demo.bat instead.
pause
:run
start "" http://localhost:5173
call npm run dev
pause

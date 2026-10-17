@echo off
REM Demo mode: fictional data, no keys, no network needed. Good for a quick look or a backup during a live demo.
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js 22.13+ is required: https://nodejs.org & pause & exit /b 1)
if not exist "backend\node_modules" call npm run setup
if not exist "frontend\node_modules" call npm run setup
start "" http://localhost:5173
call npm run demo
pause

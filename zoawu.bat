@echo off
rem Starts everything: prepares what is missing, starts Zoawu on this computer and opens the Studio in the browser.
setlocal
set "NODE_NO_WARNINGS=1"
title Zoawu
cd /d "%~dp0"

node -e "process.exit(Number(process.versions.node.split('.')[0]) < 24 ? 1 : 0)" >nul 2>nul
if errorlevel 1 (
  echo Zoawu needs Node.js 24 or later. Install it from https://nodejs.org and start this file again.
  goto stop
)
set "PNPM=pnpm"
where pnpm >nul 2>nul || set "PNPM=corepack pnpm"

echo [1/3] Getting the parts it needs...
call %PNPM% install --frozen-lockfile --reporter=silent || goto failed
echo [2/3] Building...
call %PNPM% build >"%TEMP%\zoawu-build.log" 2>&1 || (type "%TEMP%\zoawu-build.log" & goto failed)
echo [3/3] Starting. The Studio opens in your browser. Keep this window open while you work; close it to stop Zoawu.
call %PNPM% --silent zoawu serve --port 47123 --open || goto failed
exit /b 0

:failed
echo.
echo Zoawu did not start. The lines above say why.
:stop
pause
exit /b 1

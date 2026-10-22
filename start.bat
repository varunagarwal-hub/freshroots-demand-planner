@echo off
setlocal
cd /d "%~dp0"
title Freshroots Demand Planner

rem ---- 1. Node.js (free) ----
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed yet. Installing the free LTS version now...
  winget install --id OpenJS.NodeJS.LTS -e --scope user --accept-package-agreements --accept-source-agreements
  if errorlevel 1 (
    echo.
    echo Automatic install did not work. Please install Node.js LTS from https://nodejs.org
    echo then double-click start.bat again.
    pause
    exit /b 1
  )
  echo.
  echo Node.js is installed. Please close this window and double-click start.bat again.
  pause
  exit /b 0
)
for /f "tokens=1 delims=v." %%a in ('node -v') do set NODE_MAJOR=%%a
if %NODE_MAJOR% LSS 22 (
  echo Your Node.js is too old ^(version %NODE_MAJOR%^). Please install the LTS version from https://nodejs.org
  pause
  exit /b 1
)

rem ---- 2. The app's packages (first start only) ----
if not exist "node_modules\express" (
  echo First start: installing the app's free packages. This takes about a minute...
  call npm install --no-fund --no-audit --omit=dev
  if errorlevel 1 (
    echo Installing packages failed. Check your internet connection and try again.
    pause
    exit /b 1
  )
)

rem ---- 3. Settings file for the Gemini key ----
if not exist ".env" copy ".env.example" ".env" >nul

rem ---- 4. Start (the browser opens by itself) ----
node src\server.js
pause

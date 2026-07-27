@echo off
setlocal

cd /d "%~dp0"
title SPRAVKI V2

set "LOG=%~dp0start-v2.log"
echo ==== SPRAVKI V2 start %date% %time% ==== > "%LOG%"

echo.
echo ========================================
echo   SPRAVKI V2 - local start
echo ========================================
echo.
echo [INFO] Log file: %LOG%
echo [INFO] Project folder: %CD%
echo [INFO] Log file: %LOG%>>"%LOG%"
echo [INFO] Project folder: %CD%>>"%LOG%"

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js was not found. Install Node.js and run this file again.
  echo [ERROR] Node.js was not found.>>"%LOG%"
  pause
  exit /b 1
)

for /f "delims=" %%v in ('node --version') do set "NODE_VERSION=%%v"
echo [INFO] Node.js: %NODE_VERSION%
echo [INFO] Node.js: %NODE_VERSION%>>"%LOG%"

where npm >nul 2>nul
if errorlevel 1 (
  echo [ERROR] npm was not found. Check Node.js installation.
  echo [ERROR] npm was not found.>>"%LOG%"
  pause
  exit /b 1
)

for /f "delims=" %%v in ('npm.cmd --version') do set "NPM_VERSION=%%v"
echo [INFO] npm: %NPM_VERSION%
echo [INFO] npm: %NPM_VERSION%>>"%LOG%"

if not exist ".env" (
  echo [INFO] .env was not found. Creating it from .env.example.
  echo [INFO] .env was not found. Creating it from .env.example.>>"%LOG%"
  copy ".env.example" ".env" >nul
  powershell -NoProfile -ExecutionPolicy Bypass -Command "$p='.env'; $s=Get-Content $p -Raw -Encoding UTF8; $s=$s -replace 'BOT_ENABLED=1','BOT_ENABLED=0'; $s=$s -replace 'MAX_BOT_TOKEN=CHANGE_ME_MAX_BOT_TOKEN','MAX_BOT_TOKEN=dev-local-token'; $s=$s -replace 'ADMIN_INVITE_CODE=CHANGE_ME_ADMIN_CODE','ADMIN_INVITE_CODE=admin-dev'; Set-Content $p $s -Encoding UTF8" >>"%LOG%" 2>&1
  if errorlevel 1 (
    echo [ERROR] Could not create .env.
    echo [ERROR] Could not create .env.>>"%LOG%"
    type "%LOG%"
    pause
    exit /b 1
  )
)

findstr /B /C:"BOT_ENABLED=" ".env" >nul 2>nul
if errorlevel 1 (
  echo BOT_ENABLED=0>>".env"
  echo [INFO] Added BOT_ENABLED=0 to .env>>"%LOG%"
)

findstr /B /C:"MAX_BOT_TOKEN=" ".env" >nul 2>nul
if errorlevel 1 (
  echo MAX_BOT_TOKEN=dev-local-token>>".env"
  echo [INFO] Added MAX_BOT_TOKEN=dev-local-token to .env>>"%LOG%"
)

findstr /B /C:"ADMIN_INVITE_CODE=" ".env" >nul 2>nul
if errorlevel 1 (
  echo ADMIN_INVITE_CODE=admin-dev>>".env"
  echo [INFO] Added ADMIN_INVITE_CODE=admin-dev to .env>>"%LOG%"
)

if not exist "node_modules" (
  echo [INFO] Installing dependencies...
  echo [INFO] Installing dependencies...>>"%LOG%"
  call npm.cmd install >>"%LOG%" 2>&1
  if errorlevel 1 (
    echo [ERROR] Could not install dependencies.
    echo [ERROR] Could not install dependencies.>>"%LOG%"
    type "%LOG%"
    pause
    exit /b 1
  )
)

if not exist "data" (
  mkdir data >nul 2>nul
)

if not exist "data\spravki-v2.db" (
  echo [INFO] Initializing SQLite database...
  echo [INFO] Initializing SQLite database...>>"%LOG%"
  call npm.cmd run db:init >>"%LOG%" 2>&1
  if errorlevel 1 (
    echo [ERROR] Could not initialize database.
    echo [ERROR] Could not initialize database.>>"%LOG%"
    type "%LOG%"
    pause
    exit /b 1
  )
)

echo.
echo [INFO] Local client:
echo        http://localhost:3080/reception
echo.
echo [INFO] Press Ctrl+C in this window to stop the server.
echo.

if not "%SKIP_BROWSER%"=="1" (
  start "" "http://localhost:3080/reception"
)

if "%SKIP_SERVER%"=="1" (
  echo [INFO] SKIP_SERVER=1, server start skipped.
  exit /b 0
)

echo [INFO] Starting server...>>"%LOG%"
call npm.cmd run dev

echo.
echo [INFO] Server stopped. If this was not caused by Ctrl+C, check the log:
echo        %LOG%
pause

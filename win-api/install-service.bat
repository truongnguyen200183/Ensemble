@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0"

echo ===================================================
echo   Ensemble WinAPI - Cai dat Service chay nen
echo ===================================================

where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [X] Khong tim thay Node.js! Vui long cai Node.js 20+ truoc.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [1/3] Chua co node_modules, dang chay npm install...
  call npm install
  if !errorlevel! neq 0 (
    echo [X] npm install that bai!
    pause
    exit /b 1
  )
) else (
  echo [1/3] Da co node_modules.
)

if not exist ".env" (
  if exist ".env.example" copy ".env.example" ".env" >nul
)

set "TASK_NAME=EnsembleWinApiService"
set "VBS_PATH=%~dp0bin\run-service.vbs"

echo [2/3] Dang ky Task Scheduler '%TASK_NAME%' - tu chay khi dang nhap Windows...
schtasks /Create /TN "%TASK_NAME%" /TR "wscript.exe \"%VBS_PATH%\"" /SC ONLOGON /RL LIMITED /F >nul
if %errorlevel% neq 0 (
  echo [X] Khong the tao Task Scheduler '%TASK_NAME%'.
  pause
  exit /b 1
)

echo [3/3] Dang khoi dong service...
schtasks /Run /TN "%TASK_NAME%" >nul
timeout /t 3 /nobreak >nul

powershell -NoProfile -Command "try { $r = Invoke-RestMethod -Uri 'http://127.0.0.1:23100/api/health' -TimeoutSec 3; Write-Host '[OK] WinAPI Service dang chay tai http://127.0.0.1:23100 (status:' $r.status ')' -ForegroundColor Green } catch { Write-Host '[!] Service da dang ky nhung chua phan hoi kip. Kiem tra log tai %USERPROFILE%\.ensemble-win\win-api-service.log' -ForegroundColor Yellow }"

echo.
echo Log service: %USERPROFILE%\.ensemble-win\win-api-service.log
echo De go bo service: chay uninstall-service.bat
echo ===================================================
pause

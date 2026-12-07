@echo off
title Ensemble Windows Native Server
cd /d "%~dp0"

if not exist "node_modules" (
  echo [!] Chua co node_modules, dang chay npm install...
  call npm install
  if errorlevel 1 (
    echo [X] npm install that bai!
    pause
    exit /b 1
  )
)

if not exist ".env" (
  if exist ".env.example" copy ".env.example" ".env" >nul
)

echo ===================================================
echo   Ensemble Windows Native - Dang khoi dong...
echo   Web UI: http://127.0.0.1:23100
echo ===================================================

start /b cmd /c "timeout /t 2 /nobreak >nul & start "" http://127.0.0.1:23100"
call npm start
if errorlevel 1 (
  echo.
  echo [X] Server dung voi ma loi %errorlevel%
  pause
)

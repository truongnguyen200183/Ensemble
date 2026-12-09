@echo off
title Ensemble WSL Server
cd /d "%~dp0"

for /f "delims=" %%i in ('wsl wslpath -a -u "%~dp0"') do set "WSL_DIR=%%i"
set "WSL_DIR=%WSL_DIR:~0,-1%"

echo ===================================================
echo   Ensemble WSL - Dang khoi dong...
echo   Web UI: http://127.0.0.1:23000
echo ===================================================

start /b cmd /c "timeout /t 2 /nobreak >nul & start "" http://127.0.0.1:23000"
wsl -e bash -lc "cd '%WSL_DIR%' && npm start"
if errorlevel 1 (
  echo.
  echo [X] Server WSL dung voi ma loi %errorlevel%
  pause
)

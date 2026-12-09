@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0"

echo ===================================================
echo   Ensemble Windows Native - Cai dat tu dong
echo ===================================================

where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [X] Khong tim thay Node.js! Vui long cai Node.js 20+ truoc.
  pause
  exit /b 1
)

echo [1/4] Cai dat dependencies - npm install...
call npm install
if %errorlevel% neq 0 (
  echo [X] npm install that bai!
  pause
  exit /b 1
)

echo [2/4] Kiem tra file .env...
if not exist ".env" (
  copy ".env.example" ".env" >nul
  echo     Da tao .env tu .env.example
) else (
  echo     Da co .env, giu nguyen cau hinh hien tai.
)

echo [3/4] Them thu muc vao User PATH de go lenh 'collab' o moi noi...
powershell -NoProfile -Command "$dir = '%~dp0'.TrimEnd('\'); $cur = [Environment]::GetEnvironmentVariable('Path', 'User'); if (($cur -split ';') -notcontains $dir) { [Environment]::SetEnvironmentVariable('Path', ($cur.TrimEnd(';') + ';' + $dir), 'User'); Write-Host '     Da them vao User PATH.' } else { Write-Host '     Thu muc da co trong User PATH.' }"

echo [4/4] Kiem tra CLI Agent: agy / claude...
set "HAS_AGY=0"
set "HAS_CLAUDE=0"

where agy >nul 2>nul
if %errorlevel% equ 0 goto :found_agy
if exist "%USERPROFILE%\.local\bin\agy.exe" goto :found_agy_local
echo     [!] Chua tim thay 'agy' - Antigravity CLI.
goto :check_claude

:found_agy
set "HAS_AGY=1"
echo     [OK] Da tim thay 'agy' trong PATH.
goto :check_claude

:found_agy_local
set "HAS_AGY=1"
echo     [OK] Da tim thay 'agy.exe' tai %USERPROFILE%\.local\bin

:check_claude
where claude >nul 2>nul
if %errorlevel% equ 0 goto :found_claude
echo     [!] Chua tim thay 'claude' - Claude Code CLI.
goto :prompt_claude

:found_claude
set "HAS_CLAUDE=1"
echo     [OK] Da tim thay 'claude' trong PATH.

:prompt_claude
if "%HAS_CLAUDE%"=="1" goto :prompt_agy
echo.
choice /C YN /M "Ban co muon cai dat Claude Code CLI - @anthropic-ai/claude-code ngay bay gio khong"
if errorlevel 2 goto :prompt_agy
if errorlevel 1 (
  echo     Dang cai dat @anthropic-ai/claude-code...
  call npm install -g @anthropic-ai/claude-code
  if !errorlevel! equ 0 (
    echo     [OK] Da cai dat Claude Code CLI! Hay chay 'claude' de dang nhap lan dau.
  ) else (
    echo     [X] Cai dat Claude Code CLI that bai. Thu lai: npm install -g @anthropic-ai/claude-code
  )
)

:prompt_agy
if "%HAS_AGY%"=="1" goto :done_cli_check
echo.
choice /C YN /M "Chua co 'agy' - Antigravity CLI. Ban co muon cai dat 'agy' ngay bay gio khong"
if errorlevel 2 goto :done_cli_check
if errorlevel 1 (
  echo     Dang cai dat Antigravity CLI...
  powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://antigravity.google/cli/install.ps1 | iex"
  if !errorlevel! equ 0 (
    echo     [OK] Da cai dat Antigravity CLI! Hay mo terminal moi va chay 'agy' de dang nhap lan dau.
  ) else (
    echo     [X] Cai dat 'agy' that bai. Thu chay thu cong trong PowerShell: irm https://antigravity.google/cli/install.ps1 ^| iex
  )
)

:done_cli_check
echo.
echo [5/5] Kiem tra 'node-pty' - giu agy chay san trong RAM cho toc do cao...
node -e "require('node-pty')" >nul 2>nul
if %errorlevel% equ 0 goto :has_pty
echo     [!] Chua cai 'node-pty' - mac dinh dung che do spawn moi luot.
choice /C YN /M "Ban co muon cai dat 'node-pty' de giu agy chay san trong RAM khong"
if errorlevel 2 goto :finish_install
if errorlevel 1 (
  echo     Dang cai dat node-pty...
  call npm install --no-save node-pty
  if !errorlevel! equ 0 (
    echo     [OK] Da cai dat node-pty!
  ) else (
    echo     [!] Khong the cai node-pty - thieu prebuild hoac C++ Build Tools. Van chay binh thuong o che do mac dinh.
  )
)
goto :finish_install

:has_pty
echo     [OK] Da co 'node-pty' - bat che do RAM cho agy.

:finish_install
echo.
echo ===================================================
echo   Hoan tat!
echo   - Chay server + Web UI: npm start
echo   - Hoac mo terminal moi va go: collab "nhiem vu"
echo ===================================================
pause

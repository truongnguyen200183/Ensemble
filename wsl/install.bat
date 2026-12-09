@echo off
setlocal
cd /d "%~dp0"

echo ===================================================
echo   Ensemble WSL - Cai dat tu dong
echo ===================================================

where wsl >nul 2>nul
if %errorlevel% neq 0 (
  echo [X] Khong tim thay WSL! Hay chay 'wsl --install' trong PowerShell Admin truoc.
  pause
  exit /b 1
)

for /f "delims=" %%i in ('wsl wslpath -a -u "%~dp0"') do set "WSL_DIR=%%i"
set "WSL_DIR=%WSL_DIR:~0,-1%"

echo [1/2] Dang chay install.sh ben trong WSL...
wsl -e bash -lc "cd '%WSL_DIR%' && sed -i 's/\r$//' install.sh && chmod +x install.sh && ./install.sh"
if %errorlevel% neq 0 (
  echo [X] Cai dat ben trong WSL that bai!
  pause
  exit /b 1
)

echo [2/2] Them thu muc vao User PATH de go lenh 'collab' o moi noi...
powershell -NoProfile -Command "$dir = '%~dp0'.TrimEnd('\'); $cur = [Environment]::GetEnvironmentVariable('Path', 'User'); if (($cur -split ';') -notcontains $dir) { [Environment]::SetEnvironmentVariable('Path', ($cur.TrimEnd(';') + ';' + $dir), 'User'); Write-Host '     Da them vao User PATH.' } else { Write-Host '     Thu muc da co trong User PATH.' }"

echo.
echo ===================================================
echo   Hoan tat! Go 'collab "nhiem vu"' hoac chay start.bat
echo ===================================================
pause

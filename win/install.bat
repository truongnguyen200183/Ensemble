@echo off
setlocal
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

echo [1/3] Cai dat dependencies (npm install)...
call npm install
if %errorlevel% neq 0 (
  echo [X] npm install that bai!
  pause
  exit /b 1
)

echo [2/3] Kiem tra file .env...
if not exist ".env" (
  copy ".env.example" ".env" >nul
  echo     Da tao .env tu .env.example
) else (
  echo     Da co .env, giu nguyen cau hinh hien tai.
)

echo [3/3] Them thu muc vao User PATH de go lenh 'collab' o moi noi...
powershell -NoProfile -Command "$dir = '%~dp0'.TrimEnd('\'); $cur = [Environment]::GetEnvironmentVariable('Path', 'User'); if (($cur -split ';') -notcontains $dir) { [Environment]::SetEnvironmentVariable('Path', ($cur.TrimEnd(';') + ';' + $dir), 'User'); Write-Host '     Da them vao User PATH.' } else { Write-Host '     Thu muc da co trong User PATH.' }"

echo.
echo ===================================================
echo   Hoan tat!
echo   - Chay server + Web UI: npm start
echo   - Hoac mo terminal moi va go: collab "nhiem vu"
echo ===================================================
pause

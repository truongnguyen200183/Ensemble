@echo off
setlocal
cd /d "%~dp0"

set "TASK_NAME=EnsembleWinApiService"

echo ===================================================
echo   Ensemble WinAPI - Go bo Service chay nen
echo ===================================================

echo [1/3] Dung service '%TASK_NAME%'...
schtasks /End /TN "%TASK_NAME%" >nul 2>nul

echo [2/3] Dung tien trinh server tren cong 23100 - neu dang chay...
powershell -NoProfile -Command "$conns = Get-NetTCPConnection -LocalPort 23100 -State Listen -ErrorAction SilentlyContinue; foreach ($c in $conns) { Write-Host ('     Dang tat PID ' + $c.OwningProcess); Stop-Process -Id $c.OwningProcess -Force -ErrorAction SilentlyContinue }"

echo [3/3] Xoa Task Scheduler '%TASK_NAME%'...
schtasks /Delete /TN "%TASK_NAME%" /F >nul 2>nul
if %errorlevel% equ 0 goto :deleted_ok
echo     [!] Khong tim thay task '%TASK_NAME%' - co the da duoc go truoc do.
goto :done_uninstall

:deleted_ok
echo     [OK] Da go bo service '%TASK_NAME%'.

:done_uninstall
echo.
echo ===================================================
echo   Hoan tat go bo service!
echo ===================================================
pause

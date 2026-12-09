@echo off
setlocal
cd /d "%~dp0"

echo ===================================================
echo   Ensemble WSL - Go bo Service chay nen
echo ===================================================

echo [1/2] Dung va xoa systemd service 'ensemble-wsl.service'...
wsl -u root -e bash -lc "systemctl stop ensemble-wsl.service 2>/dev/null || true; systemctl disable ensemble-wsl.service 2>/dev/null || true; rm -f /etc/systemd/system/ensemble-wsl.service; systemctl daemon-reload"

echo [2/2] Dung tien trinh con dang lang nghe cong 23000 trong WSL...
wsl -e bash -lc "fuser -k 23000/tcp 2>/dev/null || true"

echo.
echo ===================================================
echo   Hoan tat go bo service!
echo ===================================================
pause

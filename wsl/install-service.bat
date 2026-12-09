@echo off
setlocal
cd /d "%~dp0"

echo ===================================================
echo   Ensemble WSL - Cai dat Service chay nen (systemd)
echo ===================================================

for /f "delims=" %%i in ('wsl wslpath -a -u "%~dp0"') do set "WSL_DIR=%%i"
set "WSL_DIR=%WSL_DIR:~0,-1%"

for /f "delims=" %%u in ('wsl -e whoami') do set "WSL_USER=%%u"

echo [1/2] Dang tao systemd service 'ensemble-wsl.service' cho user '%WSL_USER%'...
wsl -u root -e bash -lc "NODE_DIR=$(dirname $(su - %WSL_USER% -c 'command -v node' || echo '/usr/bin/node')); cat <<EOF > /etc/systemd/system/ensemble-wsl.service
[Unit]
Description=Ensemble WSL Multi-Agent Server
After=network.target

[Service]
Type=simple
User=%WSL_USER%
WorkingDirectory=%WSL_DIR%
Environment=PATH=${NODE_DIR}:/usr/local/bin:/usr/bin:/bin:/home/%WSL_USER%/.local/bin
ExecStart=${NODE_DIR}/npm start
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload && systemctl enable ensemble-wsl.service && systemctl restart ensemble-wsl.service"

if %errorlevel% neq 0 (
  echo [X] Khong the kich hoat systemd service. Hay kiem tra systemd=true trong /etc/wsl.conf.
  pause
  exit /b 1
)

echo [2/2] Kiem tra trang thai...
timeout /t 3 /nobreak >nul
powershell -NoProfile -Command "try { $r = Invoke-RestMethod -Uri 'http://127.0.0.1:23000/api/health' -TimeoutSec 3; Write-Host '[OK] Ensemble WSL Service dang chay tai http://127.0.0.1:23000 (status:' $r.status ')' -ForegroundColor Green } catch { Write-Host '[!] Service da dang ky nhung chua phan hoi kip. Kiem tra: wsl journalctl -u ensemble-wsl -n 30' -ForegroundColor Yellow }"

echo.
echo De go service: chay uninstall-service.bat
pause

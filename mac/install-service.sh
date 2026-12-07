#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
MAC_ROOT="$(pwd)"
PLIST_DIR="$HOME/Library/LaunchAgents"
PLIST_FILE="$PLIST_DIR/com.ensemble.mac.plist"
LOG_DIR="$HOME/.ensemble-mac"

echo "==================================================="
echo "  Ensemble macOS - Cài đặt Service chạy nền (launchd)"
echo "==================================================="

if ! command -v node >/dev/null 2>&1; then
  echo "[X] Không tìm thấy Node.js! Vui lòng cài Node.js 20+ trước."
  exit 1
fi

if [ ! -d "node_modules" ]; then
  echo "[1/3] Đang chạy npm install..."
  npm install
else
  echo "[1/3] Đã có node_modules."
fi

if [ ! -f ".env" ] && [ -f ".env.example" ]; then
  cp ".env.example" ".env"
fi

mkdir -p "$PLIST_DIR" "$LOG_DIR"
NODE_BIN="$(command -v node)"
NPM_BIN="$(command -v npm)"
BIN_DIR="$(dirname "$NODE_BIN")"

echo "[2/3] Tạo LaunchAgent: $PLIST_FILE"
cat > "$PLIST_FILE" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.ensemble.mac</string>
  <key>WorkingDirectory</key>
  <string>${MAC_ROOT}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${NPM_BIN}</string>
    <string>start</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>${BIN_DIR}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:${HOME}/.local/bin</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${LOG_DIR}/service.log</string>
  <key>StandardErrorPath</key>
  <string>${LOG_DIR}/service.log</string>
</dict>
</plist>
EOF

echo "[3/3] Khởi động service..."
launchctl unload "$PLIST_FILE" >/dev/null 2>&1 || true
launchctl load -w "$PLIST_FILE"
sleep 2

if curl -fsS "http://127.0.0.1:23100/api/health" >/dev/null 2>&1; then
  echo "[OK] Service đang chạy tại http://127.0.0.1:23100"
else
  echo "[!] Service đã đăng ký nhưng chưa phản hồi kịp. Xem log tại: $LOG_DIR/service.log"
fi

echo "Để gỡ service: ./uninstall-service.sh"

#!/usr/bin/env bash
set -euo pipefail

PLIST_FILE="$HOME/Library/LaunchAgents/com.ensemble.mac.plist"

echo "==================================================="
echo "  Ensemble macOS - Gỡ bỏ Service chạy nền"
echo "==================================================="

if [ -f "$PLIST_FILE" ]; then
  launchctl unload -w "$PLIST_FILE" >/dev/null 2>&1 || true
  rm -f "$PLIST_FILE"
  echo "[OK] Đã gỡ LaunchAgent: $PLIST_FILE"
else
  echo "[!] Không tìm thấy $PLIST_FILE"
fi

if command -v lsof >/dev/null 2>&1; then
  PIDS="$(lsof -ti tcp:23100 || true)"
  if [ -n "$PIDS" ]; then
    echo "Đang dừng tiến trình trên cổng 23100: $PIDS"
    kill -9 $PIDS >/dev/null 2>&1 || true
  fi
fi

echo "Hoàn tất gỡ bỏ service!"

#!/usr/bin/env bash
cd "$(dirname "$0")"

if [ ! -d "node_modules" ]; then
  echo "[!] Chưa có node_modules, đang chạy npm install..."
  npm install || { read -r -p "Nhấn Enter để thoát..."; exit 1; }
fi

if [ ! -f ".env" ] && [ -f ".env.example" ]; then
  cp ".env.example" ".env"
fi

echo "==================================================="
echo "  Ensemble macOS Native - Đang khởi động..."
echo "  Web UI: http://127.0.0.1:23100"
echo "==================================================="

(sleep 2 && open "http://127.0.0.1:23100") &
npm start

#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
MAC_ROOT="$(pwd)"

echo "==================================================="
echo "  Ensemble macOS Native - Cài đặt tự động"
echo "==================================================="

if ! command -v node >/dev/null 2>&1; then
  echo "[X] Không tìm thấy Node.js! Vui lòng cài Node.js 20+ (vd: brew install node)."
  exit 1
fi

echo "[1/3] Cài đặt dependencies (npm install)..."
npm install

echo "[2/3] Kiểm tra file .env..."
if [ ! -f ".env" ]; then
  cp ".env.example" ".env"
  echo "     Đã tạo .env từ .env.example"
else
  echo "     Đã có .env, giữ nguyên cấu hình hiện tại."
fi

echo "[3/3] Cấp quyền chạy & liên kết lệnh 'collab'..."
chmod +x "$MAC_ROOT/bin/collab" "$MAC_ROOT/install.sh"

LINK_DIR="/usr/local/bin"
if [ -d "/opt/homebrew/bin" ] && [ -w "/opt/homebrew/bin" ]; then
  LINK_DIR="/opt/homebrew/bin"
fi

if [ -w "$LINK_DIR" ]; then
  ln -sf "$MAC_ROOT/bin/collab" "$LINK_DIR/collab"
  echo "     Đã tạo symlink: $LINK_DIR/collab"
else
  mkdir -p "$HOME/.local/bin"
  ln -sf "$MAC_ROOT/bin/collab" "$HOME/.local/bin/collab"
  echo "     Đã tạo symlink: $HOME/.local/bin/collab"
  echo "     (Đảm bảo ~/.local/bin nằm trong PATH của ~/.zshrc)"
fi

echo ""
echo "==================================================="
echo "  Hoàn tất!"
echo "  - Chạy server + Web UI: npm start"
echo "  - Hoặc mở terminal và gõ: collab \"nhiệm vụ\""
echo "==================================================="

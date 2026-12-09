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

echo "[1/4] Cài đặt dependencies (npm install)..."
npm install

echo "[2/4] Kiểm tra file .env..."
if [ ! -f ".env" ]; then
  cp ".env.example" ".env"
  echo "     Đã tạo .env từ .env.example"
else
  echo "     Đã có .env, giữ nguyên cấu hình hiện tại."
fi

echo "[3/4] Cấp quyền chạy & liên kết lệnh 'collab'..."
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

echo "[4/4] Kiểm tra CLI Agent (agy / claude)..."
HAS_AGY=0
HAS_CLAUDE=0

if command -v agy >/dev/null 2>&1 || [ -x "$HOME/.local/bin/agy" ]; then
  HAS_AGY=1
  echo "     [OK] Đã tìm thấy 'agy'."
else
  echo "     [!] Chưa tìm thấy 'agy' (Antigravity CLI)."
fi

if command -v claude >/dev/null 2>&1; then
  HAS_CLAUDE=1
  echo "     [OK] Đã tìm thấy 'claude'."
else
  echo "     [!] Chưa tìm thấy 'claude' (Claude Code CLI)."
fi

if [ "$HAS_CLAUDE" -eq 0 ]; then
  read -r -p "Bạn có muốn cài đặt Claude Code CLI (@anthropic-ai/claude-code) ngay không? [y/N]: " ans_claude
  if [[ "${ans_claude:-}" =~ ^[Yy]$ ]]; then
    npm install -g @anthropic-ai/claude-code && echo "     [OK] Đã cài Claude Code CLI! Chạy 'claude' để đăng nhập."
  fi
fi

if [ "$HAS_AGY" -eq 0 ]; then
  read -r -p "Chưa có 'agy'. Bạn có muốn cài đặt Antigravity CLI ngay không? [y/N]: " ans_agy
  if [[ "${ans_agy:-}" =~ ^[Yy]$ ]]; then
    curl -fsSL https://antigravity.google/cli/install.sh | bash && echo "     [OK] Đã cài Antigravity CLI! Chạy 'agy' để đăng nhập."
  fi
fi

echo "[5/5] Kiểm tra 'node-pty' (giữ agy chạy sẵn trong RAM cho tốc độ cao)..."
if node -e "require('node-pty')" >/dev/null 2>&1; then
  echo "     [OK] Đã có 'node-pty' (bật chế độ RAM cho agy)."
else
  read -r -p "Chưa có 'node-pty'. Bạn có muốn cài 'node-pty' để giữ agy chạy sẵn trong RAM không? [y/N]: " ans_pty
  if [[ "${ans_pty:-}" =~ ^[Yy]$ ]]; then
    npm install --no-save node-pty && echo "     [OK] Đã cài đặt node-pty!" || echo "     [!] Không thể cài node-pty (vẫn chạy bình thường ở chế độ mặc định)."
  fi
fi

echo ""
echo "==================================================="
echo "  Hoàn tất!"
echo "  - Chạy server + Web UI: npm start"
echo "  - Hoặc mở terminal và gõ: collab \"nhiệm vụ\""
echo "==================================================="

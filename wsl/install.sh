#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
WSL_ROOT="$(pwd)"

echo "==================================================="
echo "  Ensemble WSL - Cài đặt tự động trong Ubuntu/WSL"
echo "==================================================="

echo "[1/4] Kiểm tra Node.js 20+ & tmux..."
if ! command -v node >/dev/null 2>&1; then
  echo "     [!] Chưa có Node.js. Đang cài đặt Node.js 20 LTS..."
  curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
  sudo apt-get install -y nodejs
else
  echo "     [OK] Node.js: $(node -v)"
fi

if ! command -v tmux >/dev/null 2>&1; then
  echo "     [!] Chưa có tmux. Đang cài đặt tmux..."
  sudo apt-get update && sudo apt-get install -y tmux
else
  echo "     [OK] tmux: $(tmux -V)"
fi

echo "[2/4] Cài đặt dependencies (npm install)..."
npm install

echo "[3/4] Kiểm tra file .env..."
if [ ! -f ".env" ]; then
  cp ".env.example" ".env"
  echo "     Đã tạo .env từ .env.example"
else
  echo "     Đã có .env, giữ nguyên cấu hình."
fi

echo "[4/4] Kiểm tra CLI Agent trong WSL (agy / claude)..."
HAS_AGY=0
HAS_CLAUDE=0

if command -v agy >/dev/null 2>&1 || [ -x "$HOME/.local/bin/agy" ]; then
  HAS_AGY=1
  echo "     [OK] Đã tìm thấy 'agy'."
else
  echo "     [!] Chưa tìm thấy 'agy' trong WSL."
fi

if command -v claude >/dev/null 2>&1; then
  HAS_CLAUDE=1
  echo "     [OK] Đã tìm thấy 'claude'."
else
  echo "     [!] Chưa tìm thấy 'claude' trong WSL."
fi

if [ "$HAS_CLAUDE" -eq 0 ]; then
  read -r -p "Bạn có muốn cài Claude Code CLI (@anthropic-ai/claude-code) trong WSL ngay không? [y/N]: " ans_claude
  if [[ "${ans_claude:-}" =~ ^[Yy]$ ]]; then
    sudo npm install -g @anthropic-ai/claude-code && echo "     [OK] Đã cài Claude Code CLI! Chạy 'claude' trong WSL để đăng nhập."
  fi
fi

if [ "$HAS_AGY" -eq 0 ]; then
  read -r -p "Chưa có 'agy' trong WSL. Bạn có muốn cài Antigravity CLI ngay không? [y/N]: " ans_agy
  if [[ "${ans_agy:-}" =~ ^[Yy]$ ]]; then
    curl -fsSL https://antigravity.google/cli/install.sh | bash && echo "     [OK] Đã cài Antigravity CLI! Chạy 'agy' trong WSL để đăng nhập."
  fi
fi

echo ""
echo "==================================================="
echo "  Hoàn tất cài đặt WSL!"
echo "  - Chạy ngay: ./start.bat (trên Windows)"
echo "  - Hoặc cài service nền: install-service.bat"
echo "==================================================="

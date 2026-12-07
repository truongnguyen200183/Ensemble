# Ensemble macOS Native (`mac`)

Phiên bản **Ensemble Multi-Agent hoàn chỉnh chạy trực tiếp trên macOS** (không phụ thuộc thư mục khác). Bạn chỉ cần copy thư mục `mac` sang máy Mac khác là cài và chạy được.

## 1. Yêu cầu
* **Node.js 20+** trên macOS (`brew install node`)
* Đã cài và đăng nhập **`agy`** (Antigravity CLI) và/hoặc **`claude`** (Claude Code CLI)

## 2. Cài đặt nhanh
```bash
cd mac
chmod +x install.sh
./install.sh
```
Hoặc chạy tay:
```bash
cd mac
npm install
cp .env.example .env
npm start
```
Mặc định Web Group Chat UI và API chạy tại **`http://127.0.0.1:23100`**.

## 3. Tính năng chính
* **Web Group Chat UI (`http://127.0.0.1:23100`)**:
  * Tạo phiên mới, đổi tên phiên, xóa phiên, dọn phiên cũ.
  * Chat nhóm real-time qua SSE (Lead bên trái, Worker/Reviewer bên phải), hỗ trợ dán ảnh `Cmd+V` hoặc đính kèm ảnh 📷.
  * Tải lịch sử tin nhắn cũ theo phân trang (`before` / `since` / `page` / `limit`).
  * Bảng cấu hình `⚙️ Model` để đổi model cho từng Agent.
* **macOS CLI (`collab`)**:
  * `collab "Phân tích module auth"` — tự bật server nếu chưa chạy, tạo phiên tại thư mục hiện tại và mở Web UI.
  * `collab "Rà soát bảo mật" review` — các chế độ: `default`, `review`, `review-fast`, `claude-worker`, `review-opus`.
  * `collab status` | `collab web` | `collab start` | `collab disband` | `collab reactivate`.
* **Lưu trữ linh hoạt (`.env`)**:
  * Mặc định lưu file JSON/JSONL tại `~/.ensemble-mac` (chạy ngay không cần cài DB).
  * Nếu muốn lưu **MongoDB**, chỉ cần điền `ENSEMBLE_MAC_MONGODB_URI` trong `.env`.

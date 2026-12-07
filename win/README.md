# Ensemble Windows Native (`win`)

Phiên bản **Ensemble Multi-Agent hoàn chỉnh chạy trực tiếp trên Windows** (không WSL, không `tmux`, không phụ thuộc thư mục khác). Bạn chỉ cần copy thư mục `win` sang máy Windows khác là chạy được.

## 1. Yêu cầu
* **Node.js 20+** trên Windows
* Đã cài và đăng nhập **`agy`** (Antigravity CLI) và/hoặc **`claude`** (Claude Code CLI) trên Windows `PATH`

## 2. Cài đặt nhanh
Chạy **`install.bat`** (hoặc chạy tay trong PowerShell):
```powershell
cd win
npm install
copy .env.example .env
npm start
```
Mặc định Web Group Chat UI và API chạy tại **`http://127.0.0.1:23100`**.

## 3. Tính năng chính
* **Web Group Chat UI (`http://127.0.0.1:23100`)**:
  * Tạo phiên mới, đổi tên phiên, xóa phiên, dọn phiên cũ.
  * Chat nhóm real-time qua SSE (Lead bên trái, Worker/Reviewer bên phải), hỗ trợ dán ảnh `Ctrl+V` hoặc đính kèm ảnh 📷.
  * Tải lịch sử tin nhắn cũ theo phân trang (`before` / `since` / `page` / `limit`).
  * Bảng cấu hình `⚙️ Model` để đổi model cho từng Agent.
* **Windows CLI (`collab`)**:
  * `collab "Phân tích module auth"` — tự bật server nếu chưa chạy, tạo phiên tại thư mục hiện tại và mở Web UI.
  * `collab "Rà soát bảo mật" review` — các chế độ: `default`, `review`, `review-fast`, `claude-worker`, `review-opus`.
  * `collab status` | `collab web` | `collab start` | `collab disband` | `collab reactivate`.
* **Lưu trữ linh hoạt (`.env`)**:
  * Mặc định lưu file JSON/JSONL tại `%USERPROFILE%\.ensemble-win` (chạy ngay không cần cài DB).
  * Nếu muốn lưu **MongoDB**, chỉ cần điền `ENSEMBLE_WIN_MONGODB_URI` trong `.env`.

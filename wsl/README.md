# Ensemble WSL (`WSL`)

Phiên bản **Ensemble Multi-Agent chạy trên WSL2 (Ubuntu + `tmux`)** được làm gọn sạch (loại bỏ toàn bộ code thừa, aider, test, script cũ từ `WSL_old`).

## 1. Yêu cầu
* Windows 10/11 đã bật **WSL2** (Ubuntu)
* Trong WSL có **Node.js 20+**, **`tmux`**, và đã đăng nhập **`agy`** / **`claude`**

## 2. Cài đặt nhanh
Chạy **`install.bat`** trên Windows (tự động vào WSL cài Node.js, `tmux`, `npm install`, `.env`, kiểm tra & cài `agy`/`claude`, và thêm `collab` vào Windows `PATH`).

## 3. Khởi chạy
* **Chạy trực tiếp**: Bấm đúp **`start.bat`** (tự mở `http://127.0.0.1:23000`).
* **Chạy ngầm dạng Service (`systemd`)**: Chạy **`install-service.bat`** (gỡ bằng **`uninstall-service.bat`**).
* **Gọi từ terminal Windows**:
  * `collab "Phân tích module HR"` | `collab "Rà soát bảo mật" review`
  * `collab status` | `collab web` | `collab start` | `collab disband` | `collab reactivate`

## 4. Lưu trữ (`.env`)
* Mặc định lưu file JSON/JSONL tại `~/.ensemble-wsl` trong WSL.
* Nếu muốn dùng **MongoDB**, điền `ENSEMBLE_WSL_MONGODB_URI` trong `.env`.

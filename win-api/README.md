# Ensemble Windows Native API (`win-api`)

Bộ **REST + SSE API điều phối đa Agent thuần Windows** (không WSL, không `tmux`, không giao diện Web), chạy trực tiếp `agy` và `claude` cài trên Windows.

---

## 1. Cài đặt & Khởi chạy

### Yêu cầu
* **Node.js 20+** trên Windows
* Đã cài và đăng nhập **`agy`** (Antigravity CLI) và/hoặc **`claude`** (Claude Code CLI) trên Windows `PATH`

### Chạy Server
```powershell
cd d:\Ensemble\win-api
npm install
npm start
```
Mặc định server lắng nghe tại `http://0.0.0.0:23100`.

### Biến môi trường & File cấu hình (`.env`)
Bạn có thể cấu hình qua file `d:\Ensemble\win-api\.env` (copy từ [`.env.example`](file:///D:/Ensemble/win-api/.env.example)) hoặc đặt biến môi trường trực tiếp (biến môi trường shell sẽ ưu tiên hơn `.env`):

| Biến | Mặc định | Mô tả |
| :--- | :--- | :--- |
| `ENSEMBLE_WIN_PORT` | `23100` | Cổng HTTP server |
| `ENSEMBLE_WIN_HOST` | `0.0.0.0` | Địa chỉ bind |
| `ENSEMBLE_WIN_API_KEY` | *(rỗng)* | Nếu đặt, mọi request (trừ `/api/health`) phải gửi header `Authorization: Bearer <KEY>` hoặc `X-Api-Key: <KEY>` |
| `ENSEMBLE_WIN_CORS_ORIGIN` | `*` | Domain cho phép CORS (phân cách bằng dấu phẩy `,`) |
| `ENSEMBLE_WIN_DATA_DIR` | `%USERPROFILE%\.ensemble-win` | Thư mục lưu `sessions.json` và `feeds/*.jsonl` (khi không dùng MongoDB) |
| `ENSEMBLE_WIN_MONGODB_URI` | *(rỗng)* | Connection string MongoDB (hoặc `MONGODB_URI`). Nếu đặt, `sessions` và `messages` được lưu vào MongoDB |
| `ENSEMBLE_WIN_MONGODB_DB` | `ensemble_win` | Tên database MongoDB sử dụng khi bật `ENSEMBLE_WIN_MONGODB_URI` |

---

## 2. Quy ước chung

### Headers
```http
Content-Type: application/json
Authorization: Bearer <ENSEMBLE_WIN_API_KEY>   # Bắt buộc nếu có cấu hình ENSEMBLE_WIN_API_KEY
```

### Mã lỗi chung
* `400 Bad Request`: `{ "error": "<chi tiết lỗi dữ liệu>" }`
* `401 Unauthorized`: `{ "error": "Unauthorized" }`
* `404 Not Found`: `{ "error": "Session not found" }`
* `500 Internal Server Error`: `{ "error": "<lỗi hệ thống>" }`

---

## 3. Chi tiết từng API (Input & Output)

### 3.1. Kiểm tra hệ thống
#### `GET /api/health`
* **Input**: Không có.
* **Output (`200 OK`)**:
```json
{
  "status": "healthy",
  "platform": "win32",
  "runtime": "windows-native",
  "storage": "mongodb",
  "clis": {
    "agy": "C:\\Users\\truon\\.local\\bin\\agy.exe",
    "claude": "C:\\Users\\truon\\AppData\\Roaming\\npm\\claude.cmd"
  },
  "uptimeSeconds": 124
}
```
*(Nếu CLI chưa cài trên Windows `PATH`, giá trị trong `clis` sẽ là `null`).*

---

### 3.2. Danh sách phiên
#### `GET /api/sessions`
* **Input**: Không có.
* **Output (`200 OK`)**:
```json
{
  "sessions": [
    {
      "id": "task-123",
      "externalId": "web-task-99",
      "task": "Phân tích module Auth",
      "notes": "Ưu tiên kiểm tra JWT",
      "rules": "Không sửa file DB",
      "workingDirectory": "D:\\Projects\\MyApp",
      "status": "active",
      "webhookUrl": "https://my-web.example.com/api/ensemble-webhook",
      "agents": [
        {
          "name": "Lead",
          "role": "LEAD",
          "model": "gemini-4-hydrogen-medium",
          "instruction": "Lập kế hoạch",
          "cliSessionId": "sess_abc123",
          "status": "active"
        }
      ],
      "createdAt": "2026-12-04T08:14:37.610Z",
      "updatedAt": "2026-12-04T08:15:10.120Z"
    }
  ]
}
```

---

### 3.3. Tạo phiên mới
#### `POST /api/sessions`
* **Input (JSON Body)**:
  * `task` *(string, bắt buộc)*: Yêu cầu nhiệm vụ.
  * `id` *(string, tùy chọn)*: Mã phiên tự đặt; nếu bỏ trống server tự sinh dạng `win-...`.
  * `externalId` *(string, tùy chọn)*: ID nhiệm vụ bên Web của bạn (sẽ được trả kèm trong mọi Webhook/SSE event).
  * `notes` *(string, tùy chọn)*: Ghi chú / mô tả chi tiết.
  * `rules` *(string, tùy chọn)*: Quy tắc bắt buộc cho các Agent.
  * `workingDirectory` *(string, tùy chọn)*: Thư mục dự án trên Windows (mặc định là `process.cwd()`).
  * `webhookUrl` *(string, tùy chọn)*: URL nhận push event từ server.
  * `webhookSecret` *(string, tùy chọn)*: Khóa bí mật để ký header `X-Ensemble-Signature` (HMAC-SHA256).
  * `autoStart` *(boolean, tùy chọn)*: `true` để khởi chạy Agent ngay khi tạo (chỉ có tác dụng khi `agents` không rỗng).
  * `agents` *(array, tùy chọn)*: Danh sách Agent (`name`, `role`, `model`, `cli` *(tùy chọn: `"agy"` | `"claude"`, nếu bỏ trống sẽ tự suy ra từ `model`)*, `instruction`).

```json
{
  "id": "task-123",
  "externalId": "web-task-99",
  "task": "Phân tích module Auth",
  "notes": "Ưu tiên kiểm tra JWT",
  "rules": "Không sửa file DB",
  "workingDirectory": "D:\\Projects\\MyApp",
  "webhookUrl": "https://my-web.example.com/api/ensemble-webhook",
  "webhookSecret": "my-secret",
  "autoStart": true,
  "agents": [
    {
      "name": "Lead",
      "role": "LEAD",
      "cli": "agy",
      "model": "gemini-4-hydrogen-medium",
      "instruction": "Lập kế hoạch và chia việc"
    },
    {
      "name": "Reviewer",
      "role": "REVIEWER",
      "cli": "claude",
      "model": "cc-sonnet-medium",
      "instruction": "Phản biện bảo mật"
    }
  ]
}
```
* **Output (`201 Created`)**:
```json
{
  "session": {
    "id": "task-123",
    "externalId": "web-task-99",
    "task": "Phân tích module Auth",
    "notes": "Ưu tiên kiểm tra JWT",
    "rules": "Không sửa file DB",
    "workingDirectory": "D:\\Projects\\MyApp",
    "status": "active",
    "webhookUrl": "https://my-web.example.com/api/ensemble-webhook",
    "webhookSecret": "my-secret",
    "agents": [
      { "name": "Lead", "role": "LEAD", "model": "gemini-4-hydrogen-medium", "instruction": "Lập kế hoạch và chia việc", "status": "active" },
      { "name": "Reviewer", "role": "REVIEWER", "model": "cc-sonnet-medium", "instruction": "Phản biện bảo mật", "status": "active" }
    ],
    "createdAt": "2026-12-04T08:14:37.610Z",
    "updatedAt": "2026-12-04T08:14:37.610Z"
  }
}
```

---

### 3.4. Xem chi tiết phiên
#### `GET /api/sessions/:id`
* **Input**: Path param `:id`.
* **Output (`200 OK`)**:
```json
{
  "session": { "...": "SessionRecord" },
  "agentsStatus": [
    {
      "name": "Lead",
      "role": "LEAD",
      "model": "gemini-4-hydrogen-medium",
      "cli": "agy",
      "state": "thinking",
      "pid": 14820,
      "cliSessionId": "sess_abc123",
      "detail": "Đang khởi chạy agy (gemini-4-hydrogen-medium)...",
      "logTail": ["[tool] read_file"],
      "updatedAt": "2026-12-04T08:15:00.000Z"
    }
  ]
}
```

---

### 3.5. Cập nhật thông tin nhiệm vụ
#### `PATCH /api/sessions/:id`
* **Input (JSON Body — gửi các trường muốn sửa)**:
```json
{
  "task": "Phân tích module Auth & OAuth2",
  "notes": "Kiểm tra thêm refresh token",
  "rules": "Không sửa file DB, chỉ xuất báo cáo",
  "workingDirectory": "D:\\Projects\\MyApp",
  "webhookUrl": "https://my-web.example.com/api/ensemble-webhook"
}
```
* **Output (`200 OK`)**:
```json
{
  "session": { "...": "SessionRecord đã cập nhật" }
}
```

---

### 3.6. Xóa phiên & dọn tiến trình
#### `DELETE /api/sessions/:id`
> Bắt buộc gọi khi bạn xóa nhiệm vụ trên Web riêng để kill sạch tiến trình Agent (`taskkill /T /F`) và xóa file feed.
* **Input**: Path param `:id`.
* **Output (`200 OK`)**:
```json
{
  "success": true,
  "deletedId": "task-123"
}
```

---

### 3.7. Khởi chạy / Kết thúc / Kích hoạt lại phiên
#### `POST /api/sessions/:id/start`
* **Input**: Không có body (yêu cầu phiên đã có ít nhất 1 Agent).
* **Output (`200 OK`)**: `{ "session": { "status": "active", ... } }`

#### `POST /api/sessions/:id/disband`
* **Input**: Không có body (ép dừng toàn bộ process Agent đang chạy).
* **Output (`200 OK`)**: `{ "session": { "status": "disbanded", "disbandedAt": "...", ... } }`

#### `POST /api/sessions/:id/reactivate`
* **Input (JSON Body, tùy chọn)**:
```json
{
  "message": "Tiếp tục rà soát phần frontend"
}
```
* **Output (`200 OK`)**: `{ "session": { "status": "active", ... } }`

---

### 3.8. Tạo / Thay đổi đội ngũ Agent
#### `PUT /api/sessions/:id/agents`
> Tự nhận biết Agent mới (khởi chạy mới), Agent bị xóa (kill process), hoặc đổi model khác họ CLI (kill & respawn), đổi model cùng họ CLI (giữ nguyên `cliSessionId`).
* **Input (JSON Body)**:
```json
{
  "agents": [
    {
      "name": "Lead",
      "role": "LEAD",
      "model": "gemini-4-neon-medium",
      "instruction": "Lập kế hoạch"
    },
    {
      "name": "Reviewer",
      "role": "REVIEWER",
      "model": "cc-opus-medium",
      "instruction": "Kiểm tra bảo mật"
    }
  ]
}
```
* **Output (`200 OK`)**:
```json
{
  "session": { "...": "SessionRecord với danh sách agents mới" }
}
```

---

### 3.9. Gửi tin nhắn / chỉ đạo tới Agent
#### `POST /api/sessions/:id/messages`
* **Input (JSON Body)**:
  * `content` *(string, bắt buộc)*: Nội dung chỉ đạo.
  * `to` *(string, tùy chọn)*: `"team"` (mặc định, gửi tất cả Agent) hoặc tên Agent cụ thể (vd `"Lead"`).
```json
{
  "to": "Lead",
  "content": "Hãy ưu tiên kiểm tra file auth.ts trước"
}
```
* **Output (`200 OK`)**:
```json
{
  "success": true,
  "message": {
    "id": "uuid-v4",
    "sessionId": "task-123",
    "from": "user",
    "to": "Lead",
    "content": "Hãy ưu tiên kiểm tra file auth.ts trước",
    "type": "chat",
    "timestamp": "2026-12-04T08:16:00.000Z"
  }
}
```

---

### 3.10. Nén & Xóa ngữ cảnh CLI (`/compact` & `/clear`)
#### `POST /api/sessions/:id/compact`
* **Input**: Không có body.
* **Output (`200 OK`)**:
```json
{
  "success": true,
  "compacted": ["Lead", "Reviewer"]
}
```

#### `POST /api/sessions/:id/clear`
* **Input**: Không có body (dừng các turn đang chạy, xóa `feed.jsonl` và reset `cliSessionId` của tất cả Agent).
* **Output (`200 OK`)**:
```json
{
  "success": true
}
```

---

### 3.11. Lấy trạng thái Live & Feed tin nhắn (Pull)
#### `GET /api/sessions/:id/status`
* **Input**: Path param `:id`.
* **Output (`200 OK`)**:
```json
{
  "sessionId": "task-123",
  "status": "active",
  "agents": [
    {
      "name": "Lead",
      "role": "LEAD",
      "model": "gemini-4-hydrogen-medium",
      "cli": "agy",
      "state": "idle",
      "pid": null,
      "cliSessionId": "sess_abc123",
      "detail": "Sẵn sàng (chờ lệnh)",
      "logTail": ["Đã đọc xong auth.ts"],
      "updatedAt": "2026-12-04T08:16:30.000Z"
    }
  ]
}
```
*(Các giá trị `state`: `"idle"` | `"thinking"` | `"running"` | `"error"` | `"offline"`).*

#### `GET /api/sessions/:id/feed`
Hỗ trợ cả **Cursor-based** (`since` / `before` / `limit`) và **Page-based** (`page` / `limit`):
* **Query params**:
  * `since` *(tùy chọn, ISO-8601)*: Lấy tin nhắn mới hơn mốc thời gian này (tăng dần).
  * `before` *(tùy chọn, ISO-8601)*: Lấy tin nhắn cũ hơn mốc thời gian này (để cuộn lên load thêm).
  * `limit` *(tùy chọn, 1..500)*: Số lượng tin tối đa trả về (nếu chỉ truyền `limit`, mặc định lấy `limit` tin mới nhất).
  * `page` *(tùy chọn, >= 1)*: Bật chế độ phân trang theo trang (mặc định `limit=50`, sắp xếp mới nhất trước trừ khi `order=asc`).
  * `order` *(tùy chọn: `"asc"` | `"desc"`)*: Thứ tự sắp xếp theo `timestamp`.
* **Output (`200 OK`) — Cursor mode**:
```json
{
  "messages": [
    {
      "id": "uuid-v4",
      "sessionId": "task-123",
      "from": "Lead",
      "to": "team",
      "content": "Đã hoàn tất phân tích file auth.ts...",
      "type": "chat",
      "timestamp": "2026-12-04T08:16:25.000Z"
    }
  ],
  "hasMore": true,
  "nextCursor": "2026-12-04T08:16:25.000Z"
}
```
* **Output (`200 OK`) — Page mode (`?page=1&limit=50`)**:
```json
{
  "messages": [...],
  "hasMore": true,
  "nextCursor": null,
  "pagination": {
    "page": 1,
    "limit": 50,
    "total": 240,
    "totalPages": 5,
    "hasMore": true
  }
}
```

---

## 4. Cơ chế Sync Real-time (SSE & Webhook)

### 4.1. SSE Stream (`GET /api/sessions/:id/events`)
* **Input**: Kết nối HTTP `GET` (`Accept: text/event-stream`).
* **Output Stream**:
```text
event: connected
data: {"sessionId":"task-123","status":"active"}

event: agent_status
data: {"event":"agent_status","sessionId":"task-123","externalId":"web-task-99","timestamp":"2026-12-04T08:15:00.000Z","data":{"name":"Lead","state":"running","pid":14820,...}}

event: agent_message
data: {"event":"agent_message","sessionId":"task-123","externalId":"web-task-99","timestamp":"2026-12-04T08:16:25.000Z","data":{"id":"...","from":"Lead","to":"team","content":"..."}}
```

### 4.2. Webhook (`POST <webhookUrl>`)
Mỗi khi có sự kiện mới, server tự động `POST` tới `webhookUrl`:
* **Headers**:
  * `Content-Type: application/json`
  * `X-Ensemble-Event: <event_name>`
  * `X-Ensemble-Signature: <hmac_sha256_hex>` *(nếu bạn truyền `webhookSecret`)*
* **Body**:
```json
{
  "event": "agent_message",
  "sessionId": "task-123",
  "externalId": "web-task-99",
  "timestamp": "2026-12-04T08:16:25.000Z",
  "data": {
    "id": "uuid-v4",
    "sessionId": "task-123",
    "from": "Lead",
    "to": "team",
    "content": "Báo cáo kết quả...",
    "type": "chat",
    "timestamp": "2026-12-04T08:16:25.000Z"
  }
}
```
* **Danh sách các loại `event`**:
  * `session_started` — `data`: `{ agents }`
  * `session_disbanded` — `data`: `{ status: "disbanded" }` hoặc `{ deleted: true }`
  * `session_reactivated` — `data`: `{ agents }`
  * `agents_updated` — `data`: `{ agents }`
  * `agent_status` — `data`: `AgentRuntimeSnapshot`
  * `agent_message` — `data`: `FeedMessage`

---

## 5. Host theo Domain trên Windows bằng IIS Reverse Proxy (Không dùng Cloudflare Tunnel)

1. Đặt `ENSEMBLE_WIN_HOST=127.0.0.1` và `ENSEMBLE_WIN_CORS_ORIGIN=https://your-domain.com`.
2. Trên **IIS**: cài **URL Rewrite** + **Application Request Routing (ARR)** (bật *Enable proxy* trong ARR).
3. Tạo Site mới gắn **Binding HTTPS** (cổng `443`, chọn SSL certificate cho domain của bạn).
4. Dùng `web.config` sau cho site IIS đó (lưu ý `responseBufferLimit="0"` để SSE `/events` truyền real-time):
```xml
<?xml version="1.0" encoding="UTF-8"?>
<configuration>
  <system.webServer>
    <rewrite>
      <rules>
        <rule name="ReverseProxyToEnsembleWinAPI" stopProcessing="true">
          <match url="(.*)" />
          <action type="Rewrite" url="http://127.0.0.1:23100/{R:1}" />
        </rule>
      </rules>
    </rewrite>
    <handlers>
      <remove name="StaticFile" />
    </handlers>
    <httpProtocol>
      <customHeaders>
        <add name="X-Accel-Buffering" value="no" />
      </customHeaders>
    </httpProtocol>
    <serverRuntime uploadReadAheadSize="1048576" />
  </system.webServer>
</configuration>
```

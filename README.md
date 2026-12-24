# Web bán hàng công nghệ

Website thương mại điện tử bán đồ công nghệ (điện thoại, laptop, phụ kiện) — đồ án môn học. Monorepo gồm `backend/` (Express 5 + Mongoose, API dưới `/api`) và `frontend/` (Next.js, chưa được tạo). Thiết kế: `docs/superpowers/specs/`.

## Chạy nhanh

Yêu cầu: Node.js 22.9+ (cần `--env-file-if-exists`), Docker.

### Cài đặt ban đầu & bật MongoDB (chạy 1 lần tại thư mục gốc repo)

```bash
docker compose up -d --wait        # MongoDB replica set chạy nền (cần cho transaction)
cd backend
npm install
npm run seed                       # dữ liệu mẫu, chạy lại an toàn
cd ../frontend
npm install
```

### Khởi chạy hệ thống (cần 3 terminal, hoặc 2 terminal nếu không dùng Chatbot AI)

Mở từng terminal tại thư mục gốc repo và chạy theo thứ tự:

**Terminal 1 — Backend API (`http://localhost:4000`):**

```bash
cd backend
npm run dev
```

**Terminal 2 — Frontend Web (`http://localhost:3000`):**

```bash
cd frontend
npm run dev:http
```

*(Để chạy bản production mượt hơn khi demo, chạy `npm run build` rồi `npm run start` trong `frontend/`.)*

**Terminal 3 — Ollama AI (`http://127.0.0.1:11434`, tùy chọn — chỉ cần khi bật `CHAT_ENABLED=true`):**

```bash
ollama serve
```

*(Chạy ở thư mục bất kỳ; lần đầu cần tải model 1 lần bằng `ollama pull qwen3:4b`. Không cần mở thêm terminal này nếu Ollama đã chạy nền sẵn.)*

Lưu ý: `npm run dev`/`npm run seed` đặt `NODE_ENV=development`. `npm start` (không đặt NODE_ENV) bắt buộc phải có `JWT_SECRET`, nếu không server từ chối khởi động; `SHIPPING_FEE` phải là số nguyên không âm.

Chạy test (cần MongoDB đang chạy, dùng DB `webbanhang_test`): trong `backend/` chạy `npm test`.

## Kiểm thử thanh toán tự động (SePay Webhook)

Khi MongoDB replica set đã chạy, từ thư mục gốc repo, chạy riêng các test webhook SePay trên database kiểm thử:

```sh
cd backend
npx --no-install cross-env NODE_ENV=test node --env-file-if-exists=.env --test tests/sepay-webhook.test.js
```

## Tài khoản dev

Chỉ dùng cho môi trường phát triển: admin `admin@shop.local` / `admin12345` (đổi bằng biến môi trường `ADMIN_PASSWORD` khi seed). Mã giảm giá mẫu: `WELCOME10`.

## Trợ lý mua sắm AI cục bộ (Ollama)

Chatbot tư vấn sản phẩm chạy hoàn toàn cục bộ qua **Ollama** (mặc định tắt qua `CHAT_ENABLED=false`, chỉ gọi loopback `127.0.0.1`/`localhost`).

### 1. Cài đặt Ollama & tải model

1. Cài đặt Ollama từ https://ollama.com (trên Windows có thể đặt `OLLAMA_MODELS` sang ổ khác nếu muốn tránh lưu model nặng trên ổ C).
2. Khởi chạy Ollama server và tải model mặc định `qwen3:4b`:

```bash
ollama serve
ollama pull qwen3:4b
```

*(Tùy chọn: có thể dùng `qwen2.5:7b` nếu máy có RAM/VRAM lớn hơn.)*

### 2. Bật cấu hình trong `backend/.env`

Sao chép các biến từ `backend/.env.example` và đặt `CHAT_ENABLED=true`:

```env
CHAT_ENABLED=true
CHAT_PROVIDER=ollama
CHAT_MODEL=qwen3:4b
CHAT_TIMEOUT_MS=20000
OLLAMA_BASE_URL=http://127.0.0.1:11434
CHAT_RETENTION_DAYS=30
CHAT_CLEANUP_INTERVAL_MS=86400000
CHAT_CLEANUP_BATCH_SIZE=100
```

> Lưu ý: `OLLAMA_BASE_URL` bắt buộc phải là địa chỉ loopback (`127.0.0.1`, `localhost` hoặc `[::1]`) và không có path/query. Nếu Ollama tạm dừng hoặc quá thời gian chờ, chatbot tự động chuyển sang chế độ lọc & xếp hạng tất định từ MongoDB (`degraded: true`).

### 3. Khởi chạy đầy đủ

Sau khi bật MongoDB nền (`docker compose up -d --wait`), mở **3 terminal** (Backend, Frontend, Ollama) theo đúng hướng dẫn ở mục **Chạy nhanh** phía trên.

### 4. Kiểm thử chatbot (không cần Ollama đang chạy)

```bash
cd backend
npx --no-install cross-env NODE_ENV=test node --env-file-if-exists=.env --test --test-concurrency=1 tests/catalog-assistant.test.js tests/chat-api.test.js tests/chat-conversations.test.js
```

## Đăng nhập bằng Google (Google OAuth 2.0)

Tính năng đăng nhập Google dùng luồng **Authorization Code + PKCE (S256)** và xác thực `id_token` qua JWKS của Google. Mặc định hệ thống chạy bình thường ngay cả khi chưa cấu hình; tính năng chỉ bật khi điền đủ `GOOGLE_CLIENT_ID` và `GOOGLE_CLIENT_SECRET` trong `backend/.env`.

### 1. Tạo OAuth 2.0 Client trên Google Cloud Console

1. Truy cập https://console.cloud.google.com/, chọn hoặc tạo dự án mới.
2. Vào **APIs & Services** → **OAuth consent screen** (hoặc **Google Auth Platform → Branding / Audience**), cấu hình loại **External**, điền tên ứng dụng và email hỗ trợ. Khi ứng dụng ở trạng thái *Testing*, thêm các email Gmail cần thử nghiệm vào danh sách **Test users**.
3. Vào **Credentials** → **Create Credentials** → **OAuth client ID**, chọn Application type là **Web application**.
4. Thêm các đường dẫn hợp lệ cho môi trường local (Next.js tại cổng `3000` sẽ proxy `/api/*` sang backend `:4000`):
   - **Authorized JavaScript origins:**
     - `http://localhost:3000`
     - `https://localhost:3000` *(nếu chạy frontend bằng `npm run dev` HTTPS)*
   - **Authorized redirect URIs:**
     - `http://localhost:3000/api/auth/google/callback`
     - `https://localhost:3000/api/auth/google/callback` *(nếu chạy HTTPS)*
5. Sao chép **Client ID** và **Client Secret** vừa tạo.

### 2. Cấu hình biến môi trường trong `backend/.env`

Sao chép các biến từ `backend/.env.example` vào `backend/.env` (không commit file `.env`) và điền giá trị thật:

```env
GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=GOCSPX-your-client-secret
# Tùy chọn: để trống sẽ tự ghép <origin>/api/auth/google/callback theo request hợp lệ
GOOGLE_CALLBACK_URL=http://localhost:3000/api/auth/google/callback
# Danh sách origin công khai được phép nhận callback (ngăn Host header injection, cách nhau bởi dấu phẩy)
GOOGLE_ALLOWED_ORIGINS=http://localhost:3000,https://localhost:3000
```

> Lưu ý:
> - Sau khi cập nhật `backend/.env`, cần khởi động lại backend (`npm run dev`).
> - `GOOGLE_CALLBACK_URL` (hoặc URL tự ghép từ `GOOGLE_ALLOWED_ORIGINS`) phải khớp **từng ký tự** với **Authorized redirect URIs** trên Google Cloud Console.
> - Nếu để trống `GOOGLE_ALLOWED_ORIGINS`, backend mặc định cho phép `http://localhost:3000`, `https://localhost:3000`, `http://127.0.0.1:3000`. Khi deploy domain thật, cần bổ sung domain đó vào `GOOGLE_ALLOWED_ORIGINS` và Google Cloud Console.
> - Tài khoản tạo mới qua Google có thể đặt mật khẩu riêng tại trang `/profile`; nếu tài khoản đã bật 2FA, sau bước xác thực Google hệ thống vẫn yêu cầu nhập mã OTP hoặc mã dự phòng.

### 3. Kiểm thử Google OAuth (không cần Client ID thật)

```bash
cd backend
npx --no-install cross-env NODE_ENV=test node --env-file-if-exists=.env --test --test-concurrency=1 tests/auth-google.test.js
```

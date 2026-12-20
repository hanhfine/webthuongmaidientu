# Web bán hàng công nghệ

Website thương mại điện tử bán đồ công nghệ (điện thoại, laptop, phụ kiện) — đồ án môn học. Monorepo gồm `backend/` (Express 5 + Mongoose, API dưới `/api`) và `frontend/` (Next.js, chưa được tạo). Thiết kế: `docs/superpowers/specs/`.

## Chạy nhanh

Yêu cầu: Node.js 22.9+ (cần `--env-file-if-exists`), Docker.

```bash
docker compose up -d --wait        # MongoDB replica set (cần cho transaction)
cd backend
npm install
npm run seed                       # dữ liệu mẫu, chạy lại an toàn
npm run dev                        # API tại http://localhost:4000
```

Lưu ý: `npm run dev`/`npm run seed` đặt `NODE_ENV=development`. `npm start` (không đặt NODE_ENV) bắt buộc phải có `JWT_SECRET`, nếu không server từ chối khởi động; `SHIPPING_FEE` phải là số nguyên không âm.

Chạy test (cần MongoDB đang chạy, dùng DB `webbanhang_test`): `npm test`.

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

```bash
# Terminal 1: MongoDB replica set (tại thư mục gốc repo)
docker compose up -d --wait

# Terminal 2: Ollama local
ollama serve

# Terminal 3: Backend API (http://localhost:4000)
cd backend
npm run dev

# Terminal 4: Frontend Web (http://localhost:3000)
cd frontend
npm install
npm run dev:http
```

### 4. Kiểm thử chatbot (không cần Ollama đang chạy)

```bash
cd backend
npx --no-install cross-env NODE_ENV=test node --env-file-if-exists=.env --test --test-concurrency=1 tests/catalog-assistant.test.js tests/chat-api.test.js tests/chat-conversations.test.js
```

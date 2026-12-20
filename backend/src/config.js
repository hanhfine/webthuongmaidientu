const DEV_SECRET = 'dev-secret-change-me-dev-secret-change-me';

const BANK_CODE_MAP = {
  vietcombank: 'VCB',
  vcb: 'VCB',
  mbbank: 'MB',
  'mb bank': 'MB',
  mb: 'MB',
  techcombank: 'TCB',
  tcb: 'TCB',
  acb: 'ACB',
  vietinbank: 'ICB',
  icb: 'ICB',
  ctg: 'ICB',
  bidv: 'BIDV',
  vpbank: 'VPB',
  vpb: 'VPB',
  tpbank: 'TPB',
  tpb: 'TPB',
  sacombank: 'STB',
  stb: 'STB',
};

function deriveBankCode(bankName) {
  const normalized = String(bankName || '').trim().toLowerCase();
  return BANK_CODE_MAP[normalized] ?? 'VCB';
}

function parsePositiveInt(raw, fallback, name) {
  const str = raw === undefined || raw === '' ? String(fallback) : String(raw).trim();
  if (!/^\d+$/.test(str) || Number(str) < 1) {
    throw new Error(`${name} must be a positive integer, got "${raw}"`);
  }
  return Number(str);
}

// Kiểm tra và chuẩn hóa URL Ollama chỉ cho phép máy chủ loopback cục bộ không kèm path/query/hash
function parseLocalOllamaBaseUrl(raw) {
  const value = raw === undefined || String(raw).trim() === '' ? 'http://127.0.0.1:11434' : String(raw).trim();
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`OLLAMA_BASE_URL must be a valid URL, got "${raw}"`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`OLLAMA_BASE_URL must use http or https, got "${raw}"`);
  }
  if (parsed.username || parsed.password) {
    throw new Error('OLLAMA_BASE_URL must not contain credentials');
  }
  if ((parsed.pathname && parsed.pathname !== '/') || parsed.search || parsed.hash) {
    throw new Error(`OLLAMA_BASE_URL must not include path, query or hash, got "${raw}"`);
  }
  const hostname = parsed.hostname.toLowerCase();
  const isLoopback = hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1' || hostname === '[::1]';
  if (!isLoopback) {
    throw new Error(`OLLAMA_BASE_URL must point to a loopback host (127.0.0.1, localhost, ::1), got "${hostname}"`);
  }
  return parsed.origin;
}

// Kiểm tra URL http/https tùy chọn (dùng cho GOOGLE_CALLBACK_URL nếu cấu hình cứng)
function parseOptionalHttpUrl(raw, name) {
  const value = raw === undefined ? '' : String(raw).trim();
  if (!value) {
    return '';
  }
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`${name} must be a valid URL, got "${raw}"`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`${name} must use http or https, got "${raw}"`);
  }
  return value.replace(/\/+$/, '');
}

// Đọc danh sách origin hợp lệ được phép nhận callback Google OAuth (chống Host header poisoning)
function parseGoogleAllowedOrigins(raw) {
  const defaults = [
    'http://localhost:3000',
    'https://localhost:3000',
    'http://127.0.0.1:3000',
  ];
  const rawList = raw ? String(raw).split(',').map((item) => item.trim()).filter(Boolean) : defaults;
  const origins = [];

  for (const item of rawList) {
    let parsed;
    try {
      parsed = new URL(item);
    } catch {
      throw new Error(`GOOGLE_ALLOWED_ORIGINS contains invalid URL "${item}"`);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`GOOGLE_ALLOWED_ORIGINS must use http or https, got "${item}"`);
    }
    if (!origins.includes(parsed.origin)) {
      origins.push(parsed.origin);
    }
  }
  return origins;
}

export function loadConfig(env) {
  const isDevLike = env.NODE_ENV === 'development' || env.NODE_ENV === 'test';
  const jwtSecret = typeof env.JWT_SECRET === 'string' ? env.JWT_SECRET.trim() : '';
  if (!jwtSecret && !isDevLike) {
    throw new Error('JWT_SECRET is required unless NODE_ENV is "development" or "test"');
  }

  const port = parsePositiveInt(env.PORT, 4000, 'PORT');

  const rawFee = env.SHIPPING_FEE === undefined || env.SHIPPING_FEE === '' ? '30000' : String(env.SHIPPING_FEE);
  if (!/^\d+$/.test(rawFee.trim())) {
    throw new Error(`SHIPPING_FEE must be a non-negative integer, got "${rawFee}"`);
  }

  const bankName = env.BANK_NAME ? String(env.BANK_NAME).trim() : 'Vietcombank';
  const rawBankCode = env.BANK_CODE ? String(env.BANK_CODE).trim().toUpperCase() : '';
  const bankCode = rawBankCode || deriveBankCode(bankName);

  const allowedIps = env.SEPAY_ALLOWED_IPS
    ? String(env.SEPAY_ALLOWED_IPS)
        .split(',')
        .map((ip) => ip.trim())
        .filter(Boolean)
    : [];

  // Kiểm tra nhà cung cấp mô hình chat chỉ chấp nhận ollama cục bộ
  const chatProvider = env.CHAT_PROVIDER ? String(env.CHAT_PROVIDER).trim().toLowerCase() : 'ollama';
  if (chatProvider !== 'ollama') {
    throw new Error(`CHAT_PROVIDER must be "ollama", got "${env.CHAT_PROVIDER}"`);
  }

  return {
    env: env.NODE_ENV ?? 'production',
    port,
    mongoUri: env.MONGODB_URI ?? 'mongodb://localhost:27017/?directConnection=true',
    dbName: env.NODE_ENV === 'test' ? 'webbanhang_test' : (env.DB_NAME ?? 'webbanhang'),
    jwtSecret: env.JWT_SECRET || DEV_SECRET,
    shippingFee: Number(rawFee),
    forceHttps: env.FORCE_HTTPS === 'true' || env.FORCE_HTTPS === '1',
    sslKeyPath: env.SSL_KEY_PATH ? String(env.SSL_KEY_PATH).trim() : '',
    sslCertPath: env.SSL_CERT_PATH ? String(env.SSL_CERT_PATH).trim() : '',
    bank: {
      name: bankName,
      code: bankCode,
      account: env.BANK_ACCOUNT ? String(env.BANK_ACCOUNT).trim() : '0123456789',
      holder: env.BANK_HOLDER ? String(env.BANK_HOLDER).trim() : 'CUA HANG CONG NGHE',
    },
    sepay: {
      webhookApiKey: env.SEPAY_WEBHOOK_API_KEY ? String(env.SEPAY_WEBHOOK_API_KEY).trim() : '',
      userApiToken: env.SEPAY_USER_API_TOKEN ? String(env.SEPAY_USER_API_TOKEN).trim() : '',
      allowedIps,
      apiBaseUrl: (env.SEPAY_API_BASE_URL ? String(env.SEPAY_API_BASE_URL).trim() : 'https://my.sepay.vn/userapi').replace(
        /\/+$/,
        '',
      ),
    },
    payment: {
      reservationMinutes: parsePositiveInt(env.PAYMENT_RESERVATION_MINUTES, 15, 'PAYMENT_RESERVATION_MINUTES'),
      partialGraceMinutes: parsePositiveInt(env.PAYMENT_PARTIAL_GRACE_MINUTES, 30, 'PAYMENT_PARTIAL_GRACE_MINUTES'),
      reconcileIntervalMs: parsePositiveInt(env.RECONCILE_INTERVAL_MS, 300000, 'RECONCILE_INTERVAL_MS'),
      expireIntervalMs: parsePositiveInt(env.EXPIRE_INTERVAL_MS, 60000, 'EXPIRE_INTERVAL_MS'),
    },
    // Cấu hình trợ lý mua sắm AI chạy cục bộ qua Ollama và lưu lịch sử hội thoại
    chat: {
      enabled: env.CHAT_ENABLED === 'true' || env.CHAT_ENABLED === '1',
      provider: chatProvider,
      model: env.CHAT_MODEL ? String(env.CHAT_MODEL).trim() : 'qwen3:4b',
      timeoutMs: parsePositiveInt(env.CHAT_TIMEOUT_MS, 20000, 'CHAT_TIMEOUT_MS'),
      ollamaBaseUrl: parseLocalOllamaBaseUrl(env.OLLAMA_BASE_URL),
      retentionDays: parsePositiveInt(env.CHAT_RETENTION_DAYS, 30, 'CHAT_RETENTION_DAYS'),
      cleanupIntervalMs: parsePositiveInt(env.CHAT_CLEANUP_INTERVAL_MS, 86400000, 'CHAT_CLEANUP_INTERVAL_MS'),
      cleanupBatchSize: parsePositiveInt(env.CHAT_CLEANUP_BATCH_SIZE, 100, 'CHAT_CLEANUP_BATCH_SIZE'),
    },
    // Cấu hình Google OAuth 2.0 (tùy chọn; kích hoạt nút Google thật khi đủ clientId & clientSecret)
    google: {
      clientId: env.GOOGLE_CLIENT_ID ? String(env.GOOGLE_CLIENT_ID).trim() : '',
      clientSecret: env.GOOGLE_CLIENT_SECRET ? String(env.GOOGLE_CLIENT_SECRET).trim() : '',
      callbackUrl: parseOptionalHttpUrl(env.GOOGLE_CALLBACK_URL, 'GOOGLE_CALLBACK_URL'),
      allowedOrigins: parseGoogleAllowedOrigins(env.GOOGLE_ALLOWED_ORIGINS),
    },
  };
}

export const config = loadConfig(process.env);

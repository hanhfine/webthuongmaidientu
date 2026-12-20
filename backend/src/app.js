import express from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import mongoose from 'mongoose';
import routes from './routes/index.js';
import { config } from './config.js';
import { AppError } from './lib/errors.js';
import { errorHandler } from './middleware/errorHandler.js';
import { securityHeaders } from './middleware/security.js';
import { pathTraversalGuard } from './middleware/pathTraversalGuard.js';
import { express5MongoSanitize } from './middleware/mongoSanitize.js';
import {
  honeypotGuard,
  scannerTarpitGuard,
  creditCardDlpMiddleware,
  createRateLimiter,
} from './middleware/wafDefense.js';

export function createApp({
  forceHttps = config.forceHttps,
  enableRateLimit = config.env !== 'test',
  tarpitMs = config.env === 'test' ? 0 : 2000,
  chatAdapter,
  chatConfig,
  googleOAuthAdapter,
  googleOAuthConfig,
} = {}) {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  // Lưu adapter và cấu hình chat / Google OAuth tùy chọn cho kiểm thử
  if (chatAdapter !== undefined) app.locals.chatAdapter = chatAdapter;
  if (chatConfig !== undefined) app.locals.chatConfig = chatConfig;
  if (googleOAuthAdapter !== undefined) app.locals.googleOAuthAdapter = googleOAuthAdapter;
  if (googleOAuthConfig !== undefined) app.locals.googleOAuthConfig = googleOAuthConfig;

  // 1. Security Headers, HTTPS & Scanner Tarpit
  app.use(securityHeaders({ forceHttps }));
  app.use(scannerTarpitGuard({ tarpitMs }));
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      frameguard: { action: 'deny' },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      hsts: false, // Managed conditionally by securityHeaders based on HTTPS
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
        },
      },
    }),
  );

  // 2. Body & Cookie Parsing
  // Pre-limiter 60/phút theo IP cố định và giới hạn JSON 16 KiB riêng cho /api/chat trước parser chung 100kb
  const chatPreLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 60,
    enabled: enableRateLimit,
    keyGenerator: (req) => `ip:${req.ip || 'unknown'}:chat-pre`,
  });
  // Lưu bộ limiter riêng cho message (10/phút) và lịch sử (60/phút) cô lập theo từng app
  app.locals.chatLimiters = {
    messageLimiter: createRateLimiter({
      windowMs: 60_000,
      max: 10,
      enabled: enableRateLimit,
      keyGenerator: (req) => (req.user?.id ? `user:${req.user.id}:chat-msg` : `ip:${req.ip || 'unknown'}:chat-msg`),
    }),
    historyLimiter: createRateLimiter({
      windowMs: 60_000,
      max: 60,
      enabled: enableRateLimit,
      keyGenerator: (req) => `user:${req.user?.id || 'anon'}:chat-history`,
    }),
  };
  app.use('/api/chat', chatPreLimiter, express.json({ limit: 16384 }), (err, req, res, next) => {
    if (err && err.type === 'entity.too.large') {
      return next(new AppError(413, 'PAYLOAD_TOO_LARGE', 'Nội dung yêu cầu vượt quá 16 KiB'));
    }
    return next(err);
  });
  // Giới hạn kích thước JSON riêng với ảnh multipart.
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  // 3. Security Sanitize, Honeypot, DLP & Rate Limiting
  app.use(express5MongoSanitize());
  app.use(pathTraversalGuard);
  app.use(honeypotGuard({ tarpitMs }));
  app.use(creditCardDlpMiddleware);

  const authLimiter = createRateLimiter({ windowMs: 60_000, max: 15, enabled: enableRateLimit });
  app.use('/api/auth/login', authLimiter);
  app.use('/api/auth/register', authLimiter);
  app.use('/api/auth/set-password', authLimiter);
  // Giới hạn tần suất thử mã 2FA, tạo lại mã dự phòng và OAuth Google để chống brute-force
  app.use('/api/auth/2fa/verify-login', authLimiter);
  app.use('/api/auth/2fa/recovery-codes/regenerate', authLimiter);
  app.use('/api/auth/google', authLimiter);
  app.use('/api/auth/google/callback', authLimiter);
  app.use('/api/promotions/validate', authLimiter);

  // 4. Health & API Routes
  app.get('/health', (req, res) => {
    res.json({
      ok: true,
      status: 'ok',
      service: 'webthuongmaidientu-api',
      db: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
      uptime: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  });
  app.use('/api', routes);

  // 5. 404 & Global Error Handler
  app.use((req, res, next) => next(new AppError(404, 'NOT_FOUND', 'Không tìm thấy')));
  app.use(errorHandler);

  return app;
}

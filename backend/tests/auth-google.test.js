// Kiểm thử luồng Google OAuth 2.0 (PKCE, state CSRF, liên kết email, 2FA bước 2 và đặt mật khẩu lần đầu)
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { AppError } from '../src/lib/errors.js';
import { generateTotpCode } from '../src/lib/totp.js';
import { User } from '../src/models/User.js';
import { setup, resetDb, teardown, createUser, loginAs } from './helpers.js';

before(setup);
beforeEach(resetDb);
after(teardown);

const TEST_GOOGLE_CONFIG = {
  clientId: 'test-google-client-id.apps.googleusercontent.com',
  clientSecret: 'test-google-client-secret',
  callbackUrl: '',
  allowedOrigins: ['http://localhost:3000', 'https://shop.example.com'],
};

// Tạo Express app test gắn adapter Google OAuth giả lập
function buildGoogleApp(exchangeFn, googleOAuthConfig = TEST_GOOGLE_CONFIG) {
  return createApp({
    enableRateLimit: false,
    tarpitMs: 0,
    googleOAuthConfig,
    googleOAuthAdapter: exchangeFn ? { exchangeAndVerifyGoogleCode: exchangeFn } : undefined,
  });
}

// Khởi chạy bước GET /api/auth/google trên origin HTTP nội bộ để supertest lưu và gửi lại cookie
async function startOAuthFlow(agent, query = '') {
  const startRes = await agent
    .get(`/api/auth/google${query}`)
    .set('X-Forwarded-Host', 'localhost:3000')
    .set('X-Forwarded-Proto', 'http')
    .expect(302);
  const authUrl = new URL(startRes.headers.location);
  return { startRes, authUrl, state: authUrl.searchParams.get('state') };
}

test('[Google OAuth] Chưa cấu hình key báo googleOAuthEnabled=false và chuyển hướng lỗi rõ ràng', async () => {
  const unconfiguredApp = buildGoogleApp(null, {
    clientId: '',
    clientSecret: '',
    callbackUrl: '',
    allowedOrigins: ['http://localhost:3000'],
  });
  const cfg = await request(unconfiguredApp).get('/api/config').expect(200);
  assert.equal(cfg.body.googleOAuthEnabled, false);

  const res = await request(unconfiguredApp).get('/api/auth/google').expect(302);
  assert.equal(res.headers.location, '/login?oauthError=not_configured');
});

test('[Google OAuth] Tạo tài khoản mới, đăng nhập không mật khẩu, đặt mật khẩu lần đầu và chặn gọi lại', async () => {
  let capturedParams = null;
  const oauthApp = buildGoogleApp(async (params) => {
    capturedParams = params;
    return {
      googleId: 'google-sub-1001',
      email: 'new.google@example.com',
      fullName: '<b>Nguyễn Google</b>',
    };
  });

  const cfg = await request(oauthApp).get('/api/config').expect(200);
  assert.equal(cfg.body.googleOAuthEnabled, true);

  // Xác nhận request qua reverse proxy HTTPS nhận đúng redirect_uri domain công khai và gắn cờ Secure
  const tunnelStart = await request(oauthApp)
    .get('/api/auth/google?redirect=/profile')
    .set('X-Forwarded-Host', 'shop.example.com')
    .set('X-Forwarded-Proto', 'https')
    .expect(302);
  const tunnelUrl = new URL(tunnelStart.headers.location);
  assert.equal(tunnelUrl.searchParams.get('redirect_uri'), 'https://shop.example.com/api/auth/google/callback');
  assert.match(tunnelStart.headers['set-cookie'][0], /google_oauth_state=.*HttpOnly.*Secure/i);

  const agent = request.agent(oauthApp);
  const { authUrl, state } = await startOAuthFlow(agent, '?redirect=/profile');
  assert.equal(authUrl.origin, 'https://accounts.google.com');
  assert.equal(authUrl.searchParams.get('redirect_uri'), 'http://localhost:3000/api/auth/google/callback');
  assert.equal(authUrl.searchParams.get('code_challenge_method'), 'S256');
  assert.ok(authUrl.searchParams.get('code_challenge'));
  assert.ok(state);

  // Callback hợp lệ tạo tài khoản mới, đặt cookie phiên và chuyển tới /profile
  const cb = await agent
    .get(`/api/auth/google/callback?code=auth-code-123&state=${encodeURIComponent(state)}`)
    .set('X-Forwarded-Host', 'localhost:3000')
    .set('X-Forwarded-Proto', 'http')
    .expect(302);
  assert.equal(cb.headers.location, '/profile');
  assert.ok(capturedParams.codeVerifier);
  assert.ok(capturedParams.expectedNonce);

  const me = await agent.get('/api/auth/me').expect(200);
  assert.equal(me.body.email, 'new.google@example.com');
  assert.equal(me.body.fullName, 'Nguyễn Google');
  assert.equal(me.body.hasPassword, false);
  assert.equal(me.body.googleLinked, true);
  assert.equal(me.body.passwordHash, undefined);

  // Tài khoản chưa đặt mật khẩu không thể đăng nhập bằng mật khẩu rỗng/bất kỳ và không thể đổi mật khẩu cũ
  await request(oauthApp).post('/api/auth/login').send({ email: 'new.google@example.com', password: 'password123' }).expect(401);
  const changeFail = await agent
    .post('/api/auth/change-password')
    .send({ currentPassword: 'password123', newPassword: 'newPassword123' })
    .expect(400);
  assert.equal(changeFail.body.code, 'PASSWORD_NOT_SET');

  // Đặt mật khẩu lần đầu thành công, thu hồi không cho gọi lại set-password lần 2
  const setPass = await agent.post('/api/auth/set-password').send({ newPassword: 'googlePass123' }).expect(200);
  assert.deepEqual(Object.keys(setPass.body), ['message']);
  const meAfterPass = await agent.get('/api/auth/me').expect(200);
  assert.equal(meAfterPass.body.hasPassword, true);

  const setAgain = await agent.post('/api/auth/set-password').send({ newPassword: 'anotherPass123' }).expect(409);
  assert.equal(setAgain.body.code, 'PASSWORD_ALREADY_SET');

  // Đăng nhập bằng email + mật khẩu vừa đặt thành công
  await request(oauthApp).post('/api/auth/login').send({ email: 'new.google@example.com', password: 'googlePass123' }).expect(200);
});

test('[Google OAuth] Chống CSRF sai state, từ chối khi hủy trên Google, chặn email chưa xác minh và tài khoản bị khóa', async () => {
  const oauthApp = buildGoogleApp(async ({ code }) => {
    if (code === 'unverified') {
      throw new AppError(403, 'GOOGLE_EMAIL_UNVERIFIED', 'Email Google chưa được xác minh');
    }
    return {
      googleId: 'google-sub-locked',
      email: 'locked.google@example.com',
      fullName: 'Locked User',
    };
  });

  // Hủy trên màn hình đồng ý của Google
  const cancelAgent = request.agent(oauthApp);
  const cancelledFlow = await startOAuthFlow(cancelAgent);
  const cancelCb = await cancelAgent
    .get(`/api/auth/google/callback?error=access_denied&state=${encodeURIComponent(cancelledFlow.state)}`)
    .expect(302);
  assert.equal(cancelCb.headers.location, '/login?oauthError=cancelled');

  // Sai state CSRF phải bị chặn
  const csrfAgent = request.agent(oauthApp);
  await startOAuthFlow(csrfAgent);
  const badStateCb = await csrfAgent.get('/api/auth/google/callback?code=ok&state=wrong-state').expect(302);
  assert.equal(badStateCb.headers.location, '/login?oauthError=invalid_state');

  // Email Google chưa xác minh bị chặn
  const unverifiedAgent = request.agent(oauthApp);
  const unverifiedFlow = await startOAuthFlow(unverifiedAgent);
  const unverifiedCb = await unverifiedAgent
    .get(`/api/auth/google/callback?code=unverified&state=${encodeURIComponent(unverifiedFlow.state)}`)
    .expect(302);
  assert.equal(unverifiedCb.headers.location, '/login?oauthError=email_unverified');

  // Tài khoản đã tồn tại nhưng bị khóa phải bị từ chối và không cấp cookie phiên
  await createUser({ email: 'locked.google@example.com', isActive: false });
  const lockedAgent = request.agent(oauthApp);
  const lockedFlow = await startOAuthFlow(lockedAgent);
  const lockedCb = await lockedAgent
    .get(`/api/auth/google/callback?code=ok&state=${encodeURIComponent(lockedFlow.state)}`)
    .expect(302);
  assert.equal(lockedCb.headers.location, '/login?oauthError=account_locked');
  await lockedAgent.get('/api/auth/me').expect(401);
});

test('[Google OAuth + 2FA] Tài khoản đã bật 2FA đăng nhập Google phải qua bước Authenticator bằng cookie HttpOnly và không lộ token trên URL', async (t) => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);

  const { agent: userAgent, user } = await loginAs({ email: 'twofa.google@example.com', password: 'password123' });
  const setupRes = await userAgent.post('/api/auth/2fa/setup').expect(200);
  const secret = setupRes.body.secret;
  await userAgent.post('/api/auth/2fa/verify-setup').send({ code: generateTotpCode(secret) }).expect(200);

  const oauthApp = buildGoogleApp(async () => ({
    googleId: 'google-sub-2fa-user',
    email: 'twofa.google@example.com',
    fullName: 'TwoFA User',
  }));

  const loginAgent = request.agent(oauthApp);
  const { state } = await startOAuthFlow(loginAgent, '?redirect=/orders');
  const cb = await loginAgent
    .get(`/api/auth/google/callback?code=ok&state=${encodeURIComponent(state)}`)
    .expect(302);

  // URL chuyển hướng không được chứa tempToken mà dùng cookie HttpOnly two_factor_pending
  assert.equal(cb.headers.location, '/login?twoFactor=google&redirect=%2Forders');
  assert.ok(!cb.headers.location.includes('tempToken'));
  await loginAgent.get('/api/auth/me').expect(401);

  // FE đọc phiên tạm từ cookie HttpOnly qua GET /api/auth/2fa/pending rồi xác thực OTP
  const pending = await loginAgent.get('/api/auth/2fa/pending').expect(200);
  assert.equal(pending.body.email, 'twofa.google@example.com');
  assert.ok(pending.body.tempToken);

  now += 30_000;
  const verified = await loginAgent
    .post('/api/auth/2fa/verify-login')
    .send({ tempToken: pending.body.tempToken, code: generateTotpCode(secret) })
    .expect(200);
  assert.equal(verified.body.email, 'twofa.google@example.com');
  assert.equal(verified.body.googleLinked, true);

  // Sau khi đăng nhập xong cookie pending phải bị xóa và /api/auth/me trả 200
  await loginAgent.get('/api/auth/2fa/pending').expect(401);
  await loginAgent.get('/api/auth/me').expect(200);

  // Chặn tài khoản Google khác chiếm email đã liên kết googleId trước đó
  const conflictApp = buildGoogleApp(async () => ({
    googleId: 'google-sub-attacker',
    email: 'twofa.google@example.com',
    fullName: 'Attacker',
  }));
  const conflictAgent = request.agent(conflictApp);
  const conflictFlow = await startOAuthFlow(conflictAgent);
  const conflictCb = await conflictAgent
    .get(`/api/auth/google/callback?code=ok&state=${encodeURIComponent(conflictFlow.state)}`)
    .expect(302);
  assert.equal(conflictCb.headers.location, '/login?oauthError=account_conflict');
  assert.equal((await User.findById(user._id)).googleId, 'google-sub-2fa-user');
});

test('[Google OAuth + 2FA] Tài khoản Google chưa đặt mật khẩu có thể bật và tắt 2FA chỉ bằng mã OTP mà không kẹt mật khẩu', async (t) => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);

  const oauthApp = buildGoogleApp(async () => ({
    googleId: 'google-sub-nopass',
    email: 'nopass.2fa@example.com',
    fullName: 'NoPass User',
  }));
  const agent = request.agent(oauthApp);
  const { state } = await startOAuthFlow(agent);
  await agent.get(`/api/auth/google/callback?code=ok&state=${encodeURIComponent(state)}`).expect(302);

  const setup = await agent.post('/api/auth/2fa/setup').expect(200);
  const secret = setup.body.secret;
  await agent.post('/api/auth/2fa/verify-setup').send({ code: generateTotpCode(secret) }).expect(200);

  now += 30_000;
  const disabled = await agent
    .post('/api/auth/2fa/disable')
    .send({ code: generateTotpCode(secret) })
    .expect(200);
  assert.equal(disabled.body.twoFactorEnabled, false);
});

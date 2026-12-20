// Kiểm thử tích hợp T06: lịch sử hội thoại MongoDB, replay, concurrency, phân quyền và dọn hết hạn
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import request from 'supertest';
import { setup, teardown, resetDb, createUser, createCategory, createProduct } from './helpers.js';
import { createApp } from '../src/app.js';
import { ChatConversation } from '../src/models/ChatConversation.js';
import { ChatTurn } from '../src/models/ChatTurn.js';
import { Product } from '../src/models/Product.js';
import { runCleanupExpiredConversationsOnce } from '../src/services/chatCleanupService.js';

const ENABLED_CHAT_CONFIG = {
  enabled: true,
  provider: 'ollama',
  model: 'qwen3:4b',
  timeoutMs: 10_000,
  ollamaBaseUrl: 'http://127.0.0.1:11434',
  retentionDays: 30,
  cleanupIntervalMs: 86_400_000,
  cleanupBatchSize: 100,
};

const DISABLED_CHAT_CONFIG = {
  ...ENABLED_CHAT_CONFIG,
  enabled: false,
};

// Tạo adapter giả lập cho T06
function createMockAdapter(overrides = {}) {
  return {
    async extractIntent() {
      return { intent: 'recommend', set: {}, clear: [], positions: [], quantity: null };
    },
    async rankAndExplain({ candidates }) {
      const top = candidates.slice(0, 3);
      const reasons = {};
      for (const c of top) reasons[c.id] = `Phù hợp (${c.name})`;
      return {
        topPickId: top[0].id,
        orderedIds: top.map((c) => c.id),
        summary: `Gợi ý ${top.length} sản phẩm phù hợp.`,
        reasons,
      };
    },
    ...overrides,
  };
}

// Tạo phiên đăng nhập cho một app kiểm thử cụ thể
async function loginAgent(testApp, role = 'customer') {
  const u = await createUser({ role });
  const agent = request.agent(testApp);
  const res = await agent.post('/api/auth/login').send({ email: u.email, password: u.password });
  assert.equal(res.status, 200);
  return { agent, user: u.user };
}

describe('T06 - Chat Conversations MongoDB', () => {
  before(setup);
  after(teardown);
  beforeEach(resetDb);

  it('chặn khách (401) và admin (403) trên các endpoint /api/chat/conversations', async () => {
    const testApp = createApp({ chatConfig: ENABLED_CHAT_CONFIG, chatAdapter: createMockAdapter() });

    const guestRes = await request(testApp).get('/api/chat/conversations');
    assert.equal(guestRes.status, 401);

    const { agent: adminAgent } = await loginAgent(testApp, 'admin');
    const adminCreate = await adminAgent.post('/api/chat/conversations').send({});
    assert.equal(adminCreate.status, 403);
    const adminList = await adminAgent.get('/api/chat/conversations');
    assert.equal(adminList.status, 403);
  });

  it('hỗ trợ CRUD, phân trang cursor/before, cách ly 2 customer (404) và giữ nguyên "< 15tr và > 10tr"', async () => {
    const testApp = createApp({ chatConfig: ENABLED_CHAT_CONFIG, chatAdapter: createMockAdapter() });
    const { agent: agentA } = await loginAgent(testApp, 'customer');
    const { agent: agentB } = await loginAgent(testApp, 'customer');

    // Validate query sai trả 400
    const badLimit = await agentA.get('/api/chat/conversations?limit=abc');
    assert.equal(badLimit.status, 400);
    const badCursor = await agentA.get('/api/chat/conversations?cursor=not_valid_base64!');
    assert.equal(badCursor.status, 400);

    // Tạo 2 hội thoại cho A
    const c1 = await agentA.post('/api/chat/conversations').send({});
    const c2 = await agentA.post('/api/chat/conversations').send({});
    assert.equal(c1.status, 201);
    assert.equal(c2.status, 201);

    // Gửi câu hỏi có ký tự < và > để xác nhận không bị stripHtml xóa mất
    const m1 = await agentA.post('/api/chat/messages').send({
      requestId: crypto.randomUUID(),
      text: 'Tìm máy < 15tr và > 10tr',
      conversationId: c1.body.id,
      version: 0,
    });
    assert.equal(m1.status, 200);
    assert.equal(m1.body.version, 1);

    // Phân trang danh sách với limit=1
    const page1 = await agentA.get('/api/chat/conversations?limit=1');
    assert.equal(page1.status, 200);
    assert.equal(page1.body.items.length, 1);
    assert.ok(page1.body.nextCursor);

    const page2 = await agentA.get(`/api/chat/conversations?limit=1&cursor=${encodeURIComponent(page1.body.nextCursor)}`);
    assert.equal(page2.status, 200);
    assert.equal(page2.body.items.length, 1);

    // Kiểm tra chi tiết hội thoại không trả inputHash và giữ nguyên text "< 15tr và > 10tr"
    const detail = await agentA.get(`/api/chat/conversations/${c1.body.id}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.turns.length, 1);
    assert.equal(detail.body.turns[0].input, 'Tìm máy < 15tr và > 10tr');
    assert.equal(detail.body.turns[0].inputHash, undefined);

    // Customer B không truy cập hoặc xóa được hội thoại của A -> 404
    const bGet = await agentB.get(`/api/chat/conversations/${c1.body.id}`);
    assert.equal(bGet.status, 404);
    assert.equal(bGet.body.code, 'CONVERSATION_NOT_FOUND');

    const bDel = await agentB.delete(`/api/chat/conversations/${c1.body.id}`);
    assert.equal(bDel.status, 404);

    // Xóa hội thoại của A -> 204 và xóa sạch ChatTurn
    const delA = await agentA.delete(`/api/chat/conversations/${c1.body.id}`);
    assert.equal(delA.status, 204);
    const remainingTurns = await ChatTurn.countDocuments({ conversationId: c1.body.id });
    assert.equal(remainingTurns, 0);
  });

  it('replay sau đổi giá và ẩn sản phẩm: hydrate giá mới, placeholder ẩn, không gọi model lại', async () => {
    let modelCalls = 0;
    const testApp = createApp({
      chatConfig: ENABLED_CHAT_CONFIG,
      chatAdapter: createMockAdapter({
        async extractIntent() {
          modelCalls += 1;
          return { intent: 'recommend', set: { category: 'Điện thoại' }, clear: [], positions: [], quantity: null };
        },
        async rankAndExplain({ candidates }) {
          modelCalls += 1;
          const top = candidates.slice(0, 2);
          const reasons = {};
          for (const c of top) reasons[c.id] = 'Đáng mua';
          return { topPickId: top[0].id, orderedIds: top.map((c) => c.id), summary: 'Gợi ý 2 mẫu', reasons };
        },
      }),
    });

    const cat = await createCategory('Điện thoại');
    const p1 = await createProduct({ name: 'Phone Active', categoryId: cat._id, brand: 'Apple', price: 20_000_000, stock: 5 });
    const p2 = await createProduct({ name: 'Phone Hidden', categoryId: cat._id, brand: 'Samsung', price: 18_000_000, stock: 5 });

    const { agent } = await loginAgent(testApp, 'customer');
    const created = await agent.post('/api/chat/conversations').send({});
    const reqId = crypto.randomUUID();

    const first = await agent.post('/api/chat/messages').send({
      requestId: reqId,
      text: 'Gợi ý điện thoại dưới 25 triệu',
      conversationId: created.body.id,
      version: 0,
    });
    assert.equal(first.status, 200);
    const callsAfterFirst = modelCalls;

    // Đổi giá p1 và ẩn p2 trong DB
    await Product.updateOne({ _id: p1._id }, { $set: { price: 21_500_000 } });
    await Product.updateOne({ _id: p2._id }, { $set: { isActive: false } });

    // Replay cùng requestId + cùng payload -> không gọi model, hydrate giá mới và ẩn p2
    const replay = await agent.post('/api/chat/messages').send({
      requestId: reqId,
      text: 'Gợi ý điện thoại dưới 25 triệu',
      conversationId: created.body.id,
      version: 0,
    });
    assert.equal(replay.status, 200);
    assert.equal(modelCalls, callsAfterFirst);
    assert.equal(replay.body.version, 1);
    assert.equal(replay.body.turnCount, 1);

    const card1 = replay.body.cards.find((c) => c.productId === String(p1._id));
    const card2 = replay.body.cards.find((c) => c.productId === String(p2._id));
    assert.equal(card1.price, 21_500_000);
    assert.equal(card2.unavailable, true);
    assert.equal(card2.price, 0);
    assert.equal(card2.name, 'Sản phẩm không còn khả dụng');

    // Gửi cùng requestId nhưng khác text -> 409 REQUEST_CONFLICT
    const conflict = await agent.post('/api/chat/messages').send({
      requestId: reqId,
      text: 'Nội dung khác',
      conversationId: created.body.id,
      version: 0,
    });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.code, 'REQUEST_CONFLICT');
  });

  it('xử lý 409 VERSION_CONFLICT, 409 TURN_LIMIT và đua đồng thời Promise.all', async () => {
    const testApp = createApp({ chatConfig: ENABLED_CHAT_CONFIG, chatAdapter: createMockAdapter() });
    const { agent } = await loginAgent(testApp, 'customer');
    const created = await agent.post('/api/chat/conversations').send({});

    // Đua 2 tin nhắn đồng thời cùng version: 0
    const [r1, r2] = await Promise.all([
      agent.post('/api/chat/messages').send({
        requestId: crypto.randomUUID(),
        text: 'reset',
        conversationId: created.body.id,
        version: 0,
      }),
      agent.post('/api/chat/messages').send({
        requestId: crypto.randomUUID(),
        text: 'reset',
        conversationId: created.body.id,
        version: 0,
      }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    assert.deepEqual(statuses, [200, 409]);

    // Đặt turnCount = 100 để kiểm tra 409 TURN_LIMIT
    await ChatConversation.updateOne({ _id: created.body.id }, { $set: { turnCount: 100, version: 5 } });
    const limitRes = await agent.post('/api/chat/messages').send({
      requestId: crypto.randomUUID(),
      text: 'reset',
      conversationId: created.body.id,
      version: 5,
    });
    assert.equal(limitRes.status, 409);
    assert.equal(limitRes.body.code, 'TURN_LIMIT');
  });

  it('DELETE khi đang chờ suy luận trả 404 và không tạo ChatTurn mồ côi', async () => {
    let releaseInference;
    const waitGate = new Promise((resolve) => {
      releaseInference = resolve;
    });
    let inferenceStarted;
    const startedPromise = new Promise((resolve) => {
      inferenceStarted = resolve;
    });

    const slowAdapter = createMockAdapter({
      async extractIntent() {
        inferenceStarted();
        await waitGate;
        return { intent: 'chitchat', set: {}, clear: [], positions: [], quantity: null };
      },
    });

    const testApp = createApp({ chatConfig: ENABLED_CHAT_CONFIG, chatAdapter: slowAdapter });
    const { agent } = await loginAgent(testApp, 'customer');
    const created = await agent.post('/api/chat/conversations').send({});

    const msgPromise = agent
      .post('/api/chat/messages')
      .send({
        requestId: crypto.randomUUID(),
        text: 'Tư vấn giúp mình một mẫu điện thoại chụp ảnh đẹp',
        conversationId: created.body.id,
        version: 0,
      })
      .then((res) => res);

    await startedPromise;
    const delRes = await agent.delete(`/api/chat/conversations/${created.body.id}`);
    assert.equal(delRes.status, 204);

    releaseInference();
    const msgRes = await msgPromise;
    assert.equal(msgRes.status, 404);
    assert.equal(msgRes.body.code, 'CONVERSATION_NOT_FOUND');

    const orphanTurns = await ChatTurn.countDocuments({ conversationId: created.body.id });
    assert.equal(orphanTurns, 0);
  });

  it('CHAT_ENABLED=false chặn tạo mới (503) nhưng vẫn cho xem, xóa và chạy worker dọn hết hạn', async () => {
    const appOn = createApp({ chatConfig: ENABLED_CHAT_CONFIG, chatAdapter: createMockAdapter() });
    const appOff = createApp({ chatConfig: DISABLED_CHAT_CONFIG, chatAdapter: createMockAdapter() });

    const { agent: agentOn, user } = await loginAgent(appOn, 'customer');
    const created = await agentOn.post('/api/chat/conversations').send({});
    assert.equal(created.status, 201);

    // Đăng nhập trên appOff với cùng tài khoản
    const agentOff = request.agent(appOff);
    await agentOff.post('/api/auth/login').send({ email: user.email, password: 'password123' });

    const offCreate = await agentOff.post('/api/chat/conversations').send({});
    assert.equal(offCreate.status, 503);

    const offList = await agentOff.get('/api/chat/conversations');
    assert.equal(offList.status, 200);
    assert.equal(offList.body.items.length, 1);

    const offGet = await agentOff.get(`/api/chat/conversations/${created.body.id}`);
    assert.equal(offGet.status, 200);

    // Kiểm tra worker dọn: xóa hội thoại hết hạn, bỏ qua hội thoại còn hạn
    const expiredConv = await ChatConversation.create({
      ownerId: user._id,
      title: 'Hội thoại cũ',
      version: 1,
      turnCount: 1,
      expiresAt: new Date(Date.now() - 10_000),
    });
    await ChatTurn.create({
      conversationId: expiredConv._id,
      ownerId: user._id,
      requestId: crypto.randomUUID(),
      inputHash: 'a'.repeat(64),
      input: 'test',
      intent: 'chitchat',
    });

    const cleanupRes = await runCleanupExpiredConversationsOnce({ batchSize: 10 });
    assert.equal(cleanupRes.deletedConversations, 1);
    assert.equal(cleanupRes.deletedTurns, 1);

    // Hội thoại còn hạn vẫn xóa được khi CHAT_ENABLED=false
    const offDel = await agentOff.delete(`/api/chat/conversations/${created.body.id}`);
    assert.equal(offDel.status, 204);
  });
});

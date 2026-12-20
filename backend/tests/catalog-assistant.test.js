// Kiểm thử đơn vị cho catalogAssistant và cấu hình chat cục bộ
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildProductCard,
  compareProducts,
  extractAllowedSpecs,
  extractRuleFilters,
  filterByLaptopSubType,
  mergeFilters,
  rankProductsDeterministic,
  sanitizeDescription,
} from '../src/lib/catalogAssistant.js';
import { loadConfig } from '../src/config.js';
import { containsChatPiiOrSecret } from '../src/services/chatService.js';
import { chatMessageRequestSchema } from '../src/validators/chatValidator.js';

describe('catalogAssistant - allowlist specs & chuẩn hóa đơn vị', () => {
  it('chỉ giữ 6 khóa allowlist và loại bỏ SKU, Nguồn dữ liệu, Bảo hành, object và mảng', () => {
    const parsed = extractAllowedSpecs({
      RAM: '16GB',
      Pin: '5000 mAh, sạc nhanh 45W',
      'Màn hình': '6.7 inch OLED 120Hz',
      'Vi xử lý': 'Snapdragon 8 Gen 3',
      'Bộ nhớ': '256GB',
      SSD: '1TB NVMe',
      'Nguồn dữ liệu': 'DummyJSON API',
      'Mã SKU': 'SMA-123',
      'Bảo hành': '2 năm',
      nestedObj: { a: 1 },
      tags: ['hot', 'sale'],
    });

    assert.deepEqual(Object.keys(parsed.specs).sort(), ['Bộ nhớ', 'Màn hình', 'Pin', 'RAM', 'SSD', 'Vi xử lý'].sort());
    assert.equal(parsed.specs['Nguồn dữ liệu'], undefined);
    assert.equal(parsed.specs['Mã SKU'], undefined);
    assert.equal(parsed.specs['Bảo hành'], undefined);
    assert.equal(parsed.ramGb, 16);
    assert.equal(parsed.batteryMah, 5000);
    assert.equal(parsed.batteryUnit, 'mAh');
    assert.equal(parsed.storageGb, 256);
    assert.equal(parsed.ssdGb, 1024);
    assert.equal(parsed.displayHz, 120);
    assert.equal(parsed.displayInch, 6.7);
  });

  it('không dùng SSD hoặc Bộ nhớ để suy ra RAM', () => {
    const parsed = extractAllowedSpecs({
      SSD: '512GB',
      'Bộ nhớ': '256GB',
    });
    assert.equal(parsed.ramGb, null);
    assert.equal(parsed.specs.RAM, undefined);
  });

  it('không nhầm đơn vị Pin (W, Wh, giờ) thành mAh và không so sánh lẫn đơn vị', () => {
    const pWatt = extractAllowedSpecs({ Pin: 'Sạc nhanh 65W' });
    const pWh = extractAllowedSpecs({ Pin: '70Wh' });
    const pHour = extractAllowedSpecs({ Pin: '18 giờ sử dụng' });

    assert.equal(pWatt.batteryMah, null);
    assert.equal(pWatt.batteryUnit, 'W');
    assert.equal(pWh.batteryMah, null);
    assert.equal(pWh.batteryUnit, 'Wh');
    assert.equal(pHour.batteryMah, null);
    assert.equal(pHour.batteryUnit, 'giờ');

    const comp = compareProducts([
      { _id: '1', name: 'Máy A', price: 10_000_000, stock: 5, isActive: true, specs: { Pin: '5000 mAh' } },
      { _id: '2', name: 'Máy B', price: 12_000_000, stock: 5, isActive: true, specs: { Pin: '70Wh' } },
    ]);
    const pinRow = comp.rows.find((r) => r.criterion === 'Pin');
    assert.equal(pinRow.diffNote, null);
    assert.equal(comp.rows.find((r) => r.criterion === 'SSD'), undefined);

    // Cùng mAh nhưng khác tốc độ sạc không hiển thị "Bằng nhau" mà ghi "Cùng dung lượng mAh"
    const compPinDiff = compareProducts([
      { _id: '1', name: 'Phone A', price: 10_000_000, stock: 5, isActive: true, specs: { Pin: '5000 mAh, Sạc 120W' } },
      { _id: '2', name: 'Phone B', price: 12_000_000, stock: 5, isActive: true, specs: { Pin: '5000 mAh, Sạc 80W' } },
    ]);
    assert.equal(compPinDiff.rows.find((r) => r.criterion === 'Pin').diffNote, 'Cùng dung lượng mAh');

    // Lọc tách nhóm con Laptop không lọt iPad/Màn hình
    const mixed = [
      { _id: '1', name: 'MacBook Air M2' },
      { _id: '2', name: 'iPad Air M2 13 inch' },
      { _id: '3', name: 'Màn hình Dell UltraSharp 27 inch' },
    ];
    assert.deepEqual(
      filterByLaptopSubType(mixed, 'laptop').map((p) => p._id),
      ['1'],
    );
    assert.deepEqual(
      filterByLaptopSubType(mixed, 'tablet').map((p) => p._id),
      ['2'],
    );
  });

  it('buildProductCard tính available theo isActive && stock > 0 và không trừ reservedStock', () => {
    const cardReserved = buildProductCard({
      _id: '507f1f77bcf86cd799439011',
      name: 'Điện thoại A',
      slug: 'dien-thoai-a',
      brand: 'Apple',
      price: 20_000_000,
      stock: 3,
      reservedStock: 3,
      isActive: true,
      specs: { RAM: '8GB', 'Mã SKU': 'HIDDEN' },
    });
    assert.equal(cardReserved.available, true);
    assert.equal(cardReserved.specs['Mã SKU'], undefined);

    const cardOut = buildProductCard({
      _id: '507f1f77bcf86cd799439012',
      name: 'Điện thoại B',
      slug: 'dien-thoai-b',
      brand: 'Apple',
      price: 20_000_000,
      stock: 0,
      reservedStock: 0,
      isActive: true,
      specs: {},
    });
    assert.equal(cardOut.available, false);
  });

  it('sanitizeDescription bỏ HTML, ký tự điều khiển và cắt <= 300 ký tự', () => {
    const raw = `<b>Siêu phẩm</b>\x00\x07 ${'a'.repeat(350)}`;
    const clean = sanitizeDescription(raw);
    assert.equal(clean.includes('<b>'), false);
    assert.equal(/[\x00-\x1f\x7f]/.test(clean), false);
    assert.ok(clean.length <= 300);
  });
});

describe('catalogAssistant - trích xuất luật và xếp hạng tất định', () => {
  it('nhận diện giá dưới (exclusive), tối đa (inclusive), hãng phủ định và RAM', () => {
    const r1 = extractRuleFilters('Tìm điện thoại dưới 15tr trừ Samsung RAM ít nhất 12GB');
    assert.equal(r1.set.category, 'Điện thoại');
    assert.equal(r1.set.maxPrice, 15_000_000);
    assert.equal(r1.set.maxPriceExclusive, true);
    assert.deepEqual(r1.set.excludedBrands, ['Samsung']);
    assert.equal(r1.set.minRamGb, 12);

    const r2 = extractRuleFilters('Laptop tối đa 20 triệu');
    assert.equal(r2.set.category, 'Laptop');
    assert.equal(r2.set.maxPrice, 20_000_000);
    assert.equal(r2.set.maxPriceExclusive, false);

    const r3 = extractRuleFilters('Bỏ giới hạn giá đi nhé');
    assert.ok(r3.clear.includes('maxPrice'));
    assert.ok(r3.clear.includes('maxPriceExclusive'));

    const r4 = extractRuleFilters('tôi muốn mua máy tầm 15 triệu cấu hình khủng');
    assert.equal(r4.set.maxPrice, 15_000_000);
    assert.equal(r4.set.maxPriceExclusive, false);
    assert.deepEqual(r4.set.needs, ['performance']);

    const r5 = extractRuleFilters('cho tôi hỏi hiện tại shop đag có những sản phẩm điện thoại gì');
    assert.equal(r5.set.category, 'Điện thoại');
    assert.ok(r5.clear.includes('maxPrice'));
    assert.ok(r5.clear.includes('brand'));

    // Nhận diện câu thêm vào giỏ có danh từ chen giữa (có dấu và không dấu)
    const r6 = extractRuleFilters('thêm sản phẩm đầu tiên vào giỏ hàng');
    assert.equal(r6.quickIntent, 'cart_preview');
    assert.deepEqual(r6.positions, [1]);

    const r7 = extractRuleFilters('bỏ chiếc thứ 2 vào giỏ');
    assert.equal(r7.quickIntent, 'cart_preview');
    assert.deepEqual(r7.positions, [2]);
  });

  it('mergeFilters xóa maxPriceExclusive khi xóa maxPrice và reset về false khi đổi trần giá mới', () => {
    const merged = mergeFilters(
      { maxPrice: 15_000_000, maxPriceExclusive: true, brand: 'Samsung' },
      { excludedBrands: ['Samsung'] },
      ['maxPrice'],
    );
    assert.equal(merged.maxPrice, undefined);
    assert.equal(merged.maxPriceExclusive, undefined);
    assert.equal(merged.brand, undefined);

    const updatedMax = mergeFilters(
      { maxPrice: 15_000_000, maxPriceExclusive: true },
      { maxPrice: 20_000_000 },
      [],
    );
    assert.equal(updatedMax.maxPrice, 20_000_000);
    assert.equal(updatedMax.maxPriceExclusive, false);

    // Đổi sang danh mục khác phải xóa toàn bộ giá, hãng và nhu cầu của danh mục cũ
    const switchedCat = mergeFilters(
      { category: 'Điện thoại', maxPrice: 15_000_000, brand: 'Xiaomi', needs: ['performance'] },
      { category: 'Laptop' },
      [],
    );
    assert.deepEqual(switchedCat, { category: 'Laptop' });

    // Chuyển chủ đề mới độc lập (resetPrevious: true) không giữ bộ lọc cũ
    const resetMerged = mergeFilters(
      { category: 'Điện thoại', maxPrice: 15_000_000, needs: ['performance'] },
      { category: 'Điện thoại', brand: 'Apple' },
      [],
      { resetPrevious: true },
    );
    assert.deepEqual(resetMerged, { category: 'Điện thoại', brand: 'Apple' });
  });

  it('rankProductsDeterministic ưu tiên còn hàng, rồi số nhu cầu khớp, đánh giá và giá', () => {
    const ranked = rankProductsDeterministic(
      [
        { _id: '0', name: 'Hết hàng', price: 9_000_000, stock: 0, isActive: true, ratingAvg: 5, ratingCount: 100, specs: { Pin: '6000 mAh' } },
        { _id: '1', name: 'A', price: 10_000_000, stock: 5, isActive: true, ratingAvg: 4.9, ratingCount: 10, specs: { Pin: '3500 mAh' } },
        { _id: '2', name: 'B', price: 12_000_000, stock: 3, isActive: true, ratingAvg: 4.5, ratingCount: 5, specs: { Pin: '5200 mAh' } },
      ],
      { needs: ['battery'] },
    );
    assert.equal(ranked[0]._id, '2');
    assert.equal(ranked[2]._id, '0');
  });

  it('loadConfig kiểm tra OLLAMA_BASE_URL và CHAT_PROVIDER chặt chẽ', () => {
    assert.throws(
      () =>
        loadConfig({
          NODE_ENV: 'test',
          OLLAMA_BASE_URL: 'https://api.openai.com',
        }),
      /loopback/,
    );
    assert.throws(
      () =>
        loadConfig({
          NODE_ENV: 'test',
          OLLAMA_BASE_URL: 'http://127.0.0.1:11434/v1?x=1',
        }),
      /path, query or hash/,
    );
    assert.throws(
      () =>
        loadConfig({
          NODE_ENV: 'test',
          CHAT_PROVIDER: 'openai',
        }),
      /CHAT_PROVIDER/,
    );
    const okCfg = loadConfig({
      NODE_ENV: 'test',
      CHAT_ENABLED: 'true',
      OLLAMA_BASE_URL: 'http://localhost:11434/',
    });
    assert.equal(okCfg.chat.enabled, true);
    assert.equal(okCfg.chat.ollamaBaseUrl, 'http://localhost:11434');
  });

  it('chặn mã đơn hex DH507F1F77, SĐT nhóm 3-3-4 và chặn gửi song song conversationId + guestContext', () => {
    assert.equal(containsChatPiiOrSecret('Kiểm tra đơn DH507F1F77 giúp mình'), true);
    assert.equal(containsChatPiiOrSecret('Số mình là 091 234 5678'), true);

    const parsed = chatMessageRequestSchema.safeParse({
      requestId: '550e8400-e29b-41d4-a716-446655440000',
      text: 'Tìm điện thoại',
      conversationId: 'conv-1',
      guestContext: { filters: {} },
    });
    assert.equal(parsed.success, false);
  });
});

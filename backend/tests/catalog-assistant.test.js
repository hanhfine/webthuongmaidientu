// Kiểm thử đơn vị cho catalogAssistant và cấu hình chat cục bộ
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildProductCard,
  cleanAssistantQuery,
  compareProducts,
  detectAccessorySubType,
  detectLaptopSubType,
  extractAllowedSpecs,
  extractCompareTargets,
  extractRuleFilters,
  filterByAccessorySubType,
  filterByKeywordTokens,
  filterByLaptopSubType,
  findBestProductMatchForQuery,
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

    // Chấp nhận subType hợp lệ trong guestContext.filters và từ chối giá trị ngoài enum
    const okSubType = chatMessageRequestSchema.safeParse({
      requestId: '550e8400-e29b-41d4-a716-446655440000',
      text: 'trừ Apple',
      guestContext: { filters: { category: 'Phụ kiện', subType: 'headphone', maxPrice: 5_000_000 } },
    });
    assert.equal(okSubType.success, true);

    const badSubType = chatMessageRequestSchema.safeParse({
      requestId: '550e8400-e29b-41d4-a716-446655440000',
      text: 'trừ Apple',
      guestContext: { filters: { category: 'Phụ kiện', subType: 'invalid_type' } },
    });
    assert.equal(badSubType.success, false);
  });
});

describe('catalogAssistant - lọc phụ kiện 2 lớp, sửa lỗi gõ giá và từ khóa phụ kiện mới', () => {
  it('nhận diện đủ 12 nhóm phụ kiện và không nhầm với điện thoại/laptop khi có từ đi kèm', () => {
    const cases = [
      ['tai nghe tầm 1 triuệ', 'Phụ kiện', 'headphone'],
      ['loa bluetooth di động dưới 4 triệu', 'Phụ kiện', 'speaker'],
      ['chuột gaming không dây', 'Phụ kiện', 'mouse'],
      ['bàn phím cơ keychron', 'Phụ kiện', 'keyboard'],
      ['đồng hồ thông minh Apple Watch', 'Phụ kiện', 'watch'],
      ['pin sạc dự phòng 20000mAh', 'Phụ kiện', 'powerbank'],
      ['củ sạc nhanh cho MacBook', 'Phụ kiện', 'charger'],
      ['sạc iPhone chính hãng', 'Phụ kiện', 'charger'],
      ['ổ cứng SSD di động 2TB', 'Phụ kiện', 'storage'],
      ['ốp lưng iPhone 12 MagSafe', 'Phụ kiện', 'case'],
      ['hub chuyển đổi USB-C cho MacBook', 'Phụ kiện', 'hub'],
      ['bút cảm ứng Apple Pencil cho iPad', 'Phụ kiện', 'stylus'],
      ['gậy selfie monopod', 'Phụ kiện', 'selfie_camera'],
    ];

    for (const [query, expectedCategory, expectedSubType] of cases) {
      const rule = extractRuleFilters(query);
      assert.equal(rule.set.category, expectedCategory, `Sai category cho: ${query}`);
      assert.equal(rule.set.subType, expectedSubType, `Sai subType cho: ${query}`);
    }

    // Không nhầm tính năng của điện thoại/laptop thành phụ kiện rời
    const phoneFastCharge = extractRuleFilters('tìm điện thoại pin trâu sạc nhanh');
    assert.equal(phoneFastCharge.set.category, 'Điện thoại');
    assert.equal(phoneFastCharge.set.subType, undefined);

    const laptopSsd = extractRuleFilters('tìm laptop SSD 512GB màn hình OLED');
    assert.equal(laptopSsd.set.category, 'Laptop');
    assert.equal(laptopSsd.set.subType, 'laptop');
    assert.equal(detectLaptopSubType('tìm laptop màn hình OLED 120Hz'), 'laptop');
    assert.equal(detectLaptopSubType('màn hình rời 27 inch cho laptop'), 'monitor');
    assert.equal(detectAccessorySubType('điện thoại loa to pin trâu'), null);
  });

  it('lọc nghiêm ngặt theo nhóm phụ kiện, tuyệt đối không fallback sang gậy selfie hay sạc dự phòng', () => {
    const accessories = [
      { _id: '1', name: 'Selfie Stick Monopod', price: 320_000 },
      { _id: '2', name: 'Apple iPhone Charger', price: 500_000 },
      { _id: '3', name: 'Pin Sạc Dự Phòng Anker 737 PowerCore', price: 2_690_000 },
      { _id: '4', name: 'Trạm Sạc Không Dây 3-trong-1 Anker MagGo', description: 'Sạc cho iPhone, Apple Watch và AirPods', price: 2_190_000 },
      { _id: '5', name: 'Beats Flex Wireless Earphones', price: 1_250_000 },
      { _id: '6', name: 'Apple HomePod Mini Cosmic Grey', price: 2_500_000 },
      { _id: '7', name: 'Sản phẩm Test Thanh Toán VietQR (2K)', price: 2_000 },
    ];

    // Khi lọc trong nhóm giá <= 1 triệu không có tai nghe -> phải trả rỗng thay vì trả Selfie Stick
    const under1m = accessories.filter((p) => p.price <= 1_000_000);
    assert.deepEqual(filterByAccessorySubType(under1m, 'headphone'), []);

    // Tai nghe chỉ khớp Beats Flex, không bị nhầm Trạm Sạc nhắc "AirPods" trong mô tả
    assert.deepEqual(
      filterByAccessorySubType(accessories, 'headphone').map((p) => p._id),
      ['5'],
    );
    // Củ sạc chỉ khớp Charger và Trạm Sạc, không lẫn Pin Sạc Dự Phòng
    assert.deepEqual(
      filterByAccessorySubType(accessories, 'charger').map((p) => p._id),
      ['2', '4'],
    );
    assert.deepEqual(
      filterByAccessorySubType(accessories, 'powerbank').map((p) => p._id),
      ['3'],
    );
    assert.deepEqual(
      filterByAccessorySubType(accessories, 'speaker').map((p) => p._id),
      ['6'],
    );
    assert.deepEqual(
      filterByAccessorySubType(accessories, 'selfie_camera').map((p) => p._id),
      ['1'],
    );
  });

  it('nhận diện đúng lỗi gõ giá "1 triuệ", số thập phân "1.5tr", viết tắt "2tr5" và bỏ qua "4K"', () => {
    const rTypo = extractRuleFilters('tai nghe tầm 1 triuệ');
    assert.equal(rTypo.set.category, 'Phụ kiện');
    assert.equal(rTypo.set.subType, 'headphone');
    assert.equal(rTypo.set.maxPrice, 1_000_000);
    assert.equal(rTypo.set.maxPriceExclusive, false);

    const rDecimal = extractRuleFilters('tai nghe dưới 1.5tr');
    assert.equal(rDecimal.set.maxPrice, 1_500_000);
    assert.equal(rDecimal.set.maxPriceExclusive, true);

    const rShort = extractRuleFilters('loa bluetooth 2tr5');
    assert.equal(rShort.set.subType, 'speaker');
    assert.equal(rShort.set.maxPrice, 2_500_000);

    const r4k = extractRuleFilters('màn hình 4K');
    assert.equal(r4k.set.category, 'Laptop');
    assert.equal(r4k.set.subType, 'monitor');
    assert.equal(r4k.set.maxPrice, undefined);
  });

  it('lớp 2 hỗ trợ phụ kiện loại mới thêm vào DB sau này (không dấu, nhiều từ, đồng nghĩa Việt-Anh)', () => {
    const rFan = extractRuleFilters('tìm quạt tản nhiệt dưới 500k');
    assert.equal(rFan.set.category, 'Phụ kiện');
    assert.equal(rFan.set.subType, undefined);
    assert.equal(rFan.set.maxPrice, 500_000);
    assert.equal(rFan.set.q, 'quạt tản nhiệt');

    const rStand = extractRuleFilters('giá đỡ laptop dưới 500k');
    assert.equal(rStand.set.category, 'Phụ kiện');
    assert.equal(rStand.set.q, 'giá đỡ laptop');

    const rCard = extractRuleFilters('thẻ nhớ 128GB');
    assert.equal(rCard.set.category, 'Phụ kiện');
    assert.equal(rCard.set.q, 'thẻ nhớ 128GB');

    const futureCatalog = [
      { _id: 'f1', name: 'Quạt Tản Nhiệt Sò Lạnh Memo DL05', brand: 'Memo', description: 'Làm mát điện thoại gaming' },
      { _id: 'f2', name: 'Balo Laptop Chống Sốc Tomtoc 16 inch', brand: 'Tomtoc', description: 'Chống nước nhẹ' },
      { _id: 'f3', name: 'Apple AirPods Max Silver', brand: 'Apple', description: 'Premium over-ear headphones with active noise cancellation' },
      { _id: 'f4', name: 'Tai nghe Chụp Tai Sony WH-1000XM5 Chống Ồn Chủ Động', brand: 'Sony', description: 'Chống ồn ANC' },
    ];

    // Khớp từ khóa không dấu và không liền kề
    assert.deepEqual(
      filterByKeywordTokens(futureCatalog, 'quat tan nhiet').map((p) => p._id),
      ['f1'],
    );
    assert.deepEqual(
      filterByKeywordTokens(futureCatalog, 'balo chong soc').map((p) => p._id),
      ['f2'],
    );
    // Khớp đồng nghĩa Việt-Anh ("chụp tai" -> "over-ear", "chống ồn" -> "noise cancellation")
    assert.deepEqual(
      filterByKeywordTokens(futureCatalog, 'chụp tai').map((p) => p._id).sort(),
      ['f3', 'f4'],
    );
    assert.deepEqual(
      filterByKeywordTokens(futureCatalog, 'chống ồn').map((p) => p._id).sort(),
      ['f3', 'f4'],
    );
    // Không tìm thấy món không tồn tại -> trả rỗng (kể cả khi mô tả sản phẩm khác có cụm phủ định "không quạt tản nhiệt")
    assert.deepEqual(filterByKeywordTokens(futureCatalog, 'máy giặt'), []);
    const negatedCatalog = [
      { _id: 'm1', name: 'MacBook Air M3', brand: 'Apple', description: 'Thiết kế không quạt tản nhiệt hoàn toàn yên tĩnh' },
    ];
    assert.deepEqual(filterByKeywordTokens(negatedCatalog, 'quạt tản nhiệt'), []);
  });

  it('cleanAssistantQuery và mergeFilters giữ đúng ngữ cảnh phụ kiện nhiều lượt', () => {
    assert.equal(cleanAssistantQuery('tai nghe bluetooth', { subType: 'headphone' }), undefined);
    assert.equal(cleanAssistantQuery('tai nghe Sony', { subType: 'headphone', brand: 'Sony' }), undefined);
    assert.equal(cleanAssistantQuery('tai nghe AirPods Pro', { subType: 'headphone' }), 'AirPods Pro');
    assert.equal(cleanAssistantQuery('chụp ảnh đẹp', {}), undefined);

    // Giữ subType khi tinh chỉnh "trừ Apple"
    const refined = mergeFilters(
      { category: 'Phụ kiện', subType: 'headphone', maxPrice: 5_000_000, maxPriceExclusive: true },
      { excludedBrands: ['Apple'] },
      [],
    );
    assert.deepEqual(refined, {
      category: 'Phụ kiện',
      subType: 'headphone',
      maxPrice: 5_000_000,
      maxPriceExclusive: true,
      excludedBrands: ['Apple'],
    });

    // Đổi từ tai nghe sang chuột phải xóa trần giá và hãng loại trừ cũ
    const switchedSub = mergeFilters(
      { category: 'Phụ kiện', subType: 'headphone', maxPrice: 5_000_000, excludedBrands: ['Apple'] },
      { category: 'Phụ kiện', subType: 'mouse' },
      [],
    );
    assert.deepEqual(switchedSub, { category: 'Phụ kiện', subType: 'mouse' });
  });

  it('tách đúng tên sản phẩm trong câu so sánh trực tiếp và chặn khớp nhầm đời máy', () => {
    // Tách tên từ nhiều mẫu câu so sánh tự nhiên
    const rVs = extractRuleFilters('so sánh iphone 16 pro vs poco đi');
    assert.equal(rVs.quickIntent, 'compare');
    assert.deepEqual(rVs.compareTargets, ['iphone 16 pro', 'poco']);

    const rAnd = extractRuleFilters('So sánh iPhone 15 Pro Max và Samsung S24 Ultra giúp mình');
    assert.equal(rAnd.quickIntent, 'compare');
    assert.deepEqual(rAnd.compareTargets, ['iPhone 15 Pro Max', 'Samsung S24 Ultra']);

    const rChoice = extractRuleFilters('nên mua MacBook Air M3 hay ThinkPad X1 Carbon?');
    assert.equal(rChoice.quickIntent, 'compare');
    assert.deepEqual(rChoice.compareTargets, ['MacBook Air M3', 'ThinkPad X1 Carbon']);

    // Không tách nhầm câu so sánh theo vị trí hoặc câu tìm nhiều phụ kiện
    const rPos = extractRuleFilters('so sánh 2 con đầu');
    assert.equal(rPos.quickIntent, 'compare');
    assert.deepEqual(rPos.compareTargets, []);

    const rSearch = extractRuleFilters('tìm chuột và bàn phím dưới 2 triệu');
    assert.equal(rSearch.quickIntent, null);
    assert.deepEqual(rSearch.compareTargets, []);

    // Chống khớp nhầm số đời máy (iPhone 16 Pro không được khớp sang iPhone 15 Pro Max, chỉ gợi ý gần nhất)
    const samplePhones = [
      { _id: 'p1', name: 'iPhone 15 Pro Max 512GB Titan Xanh', brand: 'Apple', stock: 10, isActive: true },
      { _id: 'p2', name: 'Xiaomi POCO F6 Pro 5G', brand: 'Xiaomi', stock: 8, isActive: true },
      { _id: 'p3', name: 'Samsung Galaxy S24 Ultra 5G', brand: 'Samsung', stock: 5, isActive: true },
    ];

    const missingIphone16 = findBestProductMatchForQuery(samplePhones, 'iphone 16 pro');
    assert.equal(missingIphone16.match, null);
    assert.equal(missingIphone16.closest?._id, 'p1');

    const matchedPoco = findBestProductMatchForQuery(samplePhones, 'poco');
    assert.equal(matchedPoco.match?._id, 'p2');

    const matchedIphone15 = findBestProductMatchForQuery(samplePhones, 'iphone 15 pro max');
    assert.equal(matchedIphone15.match?._id, 'p1');

    assert.deepEqual(extractCompareTargets('so sánh con đầu và con thứ hai', [1, 2]), []);
  });

  it('nhận diện câu hỏi nhờ chọn mẫu, chặn từ khóa rác và xử lý cờ awaitingChoiceNeed', () => {
    // Câu hỏi chung chưa nêu nhu cầu -> isChoiceAdvice=true, hasChoiceCriteria=false và không sinh q rác
    const rAsk = extractRuleFilters('theo bạn tôi nên chọn cái nào');
    assert.equal(rAsk.isChoiceAdvice, true);
    assert.equal(rAsk.hasChoiceCriteria, false);
    assert.equal(rAsk.set.q, undefined);

    const rBetter = extractRuleFilters('cái nào tốt hơn');
    assert.equal(rBetter.isChoiceAdvice, true);
    assert.equal(rBetter.hasChoiceCriteria, false);
    assert.equal(rBetter.set.q, undefined);

    // Câu hỏi đã kèm nhu cầu rõ ràng -> hasChoiceCriteria=true
    const rWithNeed = extractRuleFilters('theo bạn nên chọn cái nào để chơi game và tiết kiệm');
    assert.equal(rWithNeed.isChoiceAdvice, true);
    assert.equal(rWithNeed.hasChoiceCriteria, true);
    assert.ok(rWithNeed.set.needs.includes('performance'));
    assert.ok(rWithNeed.set.needs.includes('budget'));

    // Câu tìm kiếm mới có nêu danh mục -> không bị nhầm sang luồng chọn mẫu cũ
    const rNewSearch = extractRuleFilters('nên mua điện thoại nào dưới 15 triệu');
    assert.equal(rNewSearch.isChoiceAdvice, false);
    assert.equal(rNewSearch.set.category, 'Điện thoại');
    assert.equal(rNewSearch.set.maxPrice, 15_000_000);

    // Validator chấp nhận awaitingChoiceNeed boolean và mergeFilters tự xóa cờ khi chuyển sang tìm kiếm thường
    const okFlag = chatMessageRequestSchema.safeParse({
      requestId: '550e8400-e29b-41d4-a716-446655440000',
      text: 'chơi game và tiết kiệm',
      guestContext: { filters: { awaitingChoiceNeed: true } },
    });
    assert.equal(okFlag.success, true);

    const badFlag = chatMessageRequestSchema.safeParse({
      requestId: '550e8400-e29b-41d4-a716-446655440000',
      text: 'chơi game',
      guestContext: { filters: { awaitingChoiceNeed: 'yes' } },
    });
    assert.equal(badFlag.success, false);

    const mergedAfterFlag = mergeFilters({ awaitingChoiceNeed: true, category: 'Điện thoại' }, { brand: 'Apple' }, []);
    assert.equal(mergedAfterFlag.awaitingChoiceNeed, undefined);
    assert.equal(mergedAfterFlag.brand, 'Apple');
  });
});

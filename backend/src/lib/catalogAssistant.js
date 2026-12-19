// Tiện ích chuẩn hóa thông số, trích xuất bộ lọc và xếp hạng sản phẩm cho trợ lý AI
import { stripHtml } from './sanitize.js';

export const ALLOWED_SPEC_KEYS = ['RAM', 'Pin', 'Màn hình', 'Vi xử lý', 'Bộ nhớ', 'SSD'];

const ALLOWED_SPEC_KEY_MAP = new Map(ALLOWED_SPEC_KEYS.map((key) => [key.toLowerCase(), key]));

const CONTROL_CHAR_REGEX = /[\x00-\x1f\x7f]+/g;

const KNOWN_BRANDS = [
  'Apple',
  'Samsung',
  'Xiaomi',
  'OPPO',
  'Vivo',
  'Realme',
  'Nokia',
  'ASUS',
  'Acer',
  'Dell',
  'HP',
  'Lenovo',
  'MSI',
  'LG',
  'Sony',
  'Logitech',
  'Anker',
  'Keychron',
  'WD',
  'SanDisk',
  'Silicon Power',
];

// Bản đồ tiêu chí nhu cầu sang hàm kiểm tra bằng chứng từ thông số sản phẩm
export const NEED_MAP = {
  performance: (parsedSpecs, product) => {
    const hasStrongRam = parsedSpecs.ramGb !== null && parsedSpecs.ramGb >= 12;
    const cpu = String(parsedSpecs.specs['Vi xử lý'] || '').toLowerCase();
    const hasStrongCpu = /(a17|a18|m1|m2|m3|m4|snapdragon\s*8|dimensity\s*9|core\s*i7|core\s*i9|ultra\s*7|ultra\s*9|ryzen\s*7|ryzen\s*9)/i.test(
      cpu,
    );
    return hasStrongRam || hasStrongCpu || Number(product.price) >= 20_000_000;
  },
  battery: (parsedSpecs) => {
    return parsedSpecs.batteryMah !== null && parsedSpecs.batteryMah >= 4500;
  },
  display: (parsedSpecs) => {
    const screen = String(parsedSpecs.specs['Màn hình'] || '').toLowerCase();
    const hasHighHz = parsedSpecs.displayHz !== null && parsedSpecs.displayHz >= 120;
    const hasGoodPanel = /(oled|amoled|qled|retina|mini-led|2k|4k)/i.test(screen);
    return hasHighHz || hasGoodPanel;
  },
  storage: (parsedSpecs) => {
    const storageGb = parsedSpecs.storageGb ?? parsedSpecs.ssdGb;
    return storageGb !== null && storageGb >= 256;
  },
  budget: (_parsedSpecs, product) => {
    return Number(product.price) > 0 && Number(product.price) <= 15_000_000;
  },
};

// Làm sạch mô tả sản phẩm bằng cách bỏ HTML, ký tự điều khiển và giới hạn 300 ký tự
export function sanitizeDescription(raw, maxLength = 300) {
  if (typeof raw !== 'string') return '';
  const cleaned = stripHtml(raw).replace(CONTROL_CHAR_REGEX, ' ').replace(/\s+/g, ' ').trim();
  if (cleaned.length <= maxLength) return cleaned;
  return `${cleaned.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

// Làm sạch giá trị thông số đơn (chỉ nhận chuỗi hoặc số hữu hạn, loại bỏ object và mảng)
function sanitizeSpecValue(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    return String(value);
  }
  if (typeof value !== 'string') return null;
  const cleaned = stripHtml(value).replace(CONTROL_CHAR_REGEX, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  return cleaned.length > 120 ? `${cleaned.slice(0, 119).trimEnd()}…` : cleaned;
}

// Trích xuất giá trị RAM theo đơn vị GB từ trường specs.RAM
export function parseRamGb(raw) {
  if (typeof raw !== 'string') return null;
  const match = raw.match(/(\d+(?:\.\d+)?)\s*GB\b/i);
  if (!match) return null;
  const num = Number(match[1]);
  return Number.isFinite(num) && num > 0 ? num : null;
}

// Trích xuất dung lượng Pin theo mAh (không nhầm với W, Wh hoặc giờ)
export function parseBatteryMah(raw) {
  if (typeof raw !== 'string') return null;
  const match = raw.match(/(\d+(?:[.,]\d+)?)\s*mAh\b/i);
  if (!match) return null;
  const normalized = match[1].replace(',', '');
  const num = Number(normalized);
  return Number.isFinite(num) && num > 0 ? Math.round(num) : null;
}

// Trích xuất đơn vị Pin để tránh so sánh lẫn mAh, Wh, giờ và W
export function detectBatteryUnit(raw) {
  if (typeof raw !== 'string') return null;
  if (/(?:\d\s*|\b)mAh\b/i.test(raw)) return 'mAh';
  if (/(?:\d\s*|\b)Wh\b/i.test(raw)) return 'Wh';
  if (/(?:\d\s*|\b)(?:giờ|hours?|h)(?=$|[\s,;.)])/i.test(raw)) return 'giờ';
  if (/(?:\d\s*|\b)W\b/.test(raw)) return 'W';
  return null;
}

// Trích xuất dung lượng Bộ nhớ hoặc SSD quy đổi về GB (hỗ trợ GB và TB)
export function parseStorageGb(raw) {
  if (typeof raw !== 'string') return null;
  const tbMatch = raw.match(/(\d+(?:\.\d+)?)\s*TB\b/i);
  if (tbMatch) {
    const num = Number(tbMatch[1]);
    return Number.isFinite(num) && num > 0 ? Math.round(num * 1024) : null;
  }
  const gbMatch = raw.match(/(\d+(?:\.\d+)?)\s*GB\b/i);
  if (gbMatch) {
    const num = Number(gbMatch[1]);
    return Number.isFinite(num) && num > 0 ? Math.round(num) : null;
  }
  return null;
}

// Trích xuất tần số quét (Hz) và kích thước (inch) của màn hình
export function parseDisplayMetrics(raw) {
  if (typeof raw !== 'string') return { displayHz: null, displayInch: null };
  const hzMatch = raw.match(/(\d+(?:\.\d+)?)\s*Hz\b/i);
  const inchMatch = raw.match(/(\d+(?:\.\d+)?)\s*(?:inch|"|'')/i);
  const displayHz = hzMatch && Number.isFinite(Number(hzMatch[1])) ? Number(hzMatch[1]) : null;
  const displayInch = inchMatch && Number.isFinite(Number(inchMatch[1])) ? Number(inchMatch[1]) : null;
  return { displayHz, displayInch };
}

// Lọc specs sản phẩm theo allowlist 6 khóa và trích xuất các chỉ số chuẩn hóa
export function extractAllowedSpecs(rawSpecs) {
  const specs = {};
  if (rawSpecs && typeof rawSpecs === 'object' && !Array.isArray(rawSpecs)) {
    for (const [rawKey, rawValue] of Object.entries(rawSpecs)) {
      const canonicalKey = ALLOWED_SPEC_KEY_MAP.get(String(rawKey).trim().toLowerCase());
      if (!canonicalKey) continue;
      const safeValue = sanitizeSpecValue(rawValue);
      if (!safeValue) continue;
      specs[canonicalKey] = safeValue;
    }
  }

  // Tuyệt đối không dùng SSD hoặc Bộ nhớ để suy ra RAM
  const ramGb = specs.RAM ? parseRamGb(specs.RAM) : null;
  const batteryMah = specs.Pin ? parseBatteryMah(specs.Pin) : null;
  const batteryUnit = specs.Pin ? detectBatteryUnit(specs.Pin) : null;
  const storageGb = specs['Bộ nhớ'] ? parseStorageGb(specs['Bộ nhớ']) : null;
  const ssdGb = specs.SSD ? parseStorageGb(specs.SSD) : null;
  const { displayHz, displayInch } = specs['Màn hình']
    ? parseDisplayMetrics(specs['Màn hình'])
    : { displayHz: null, displayInch: null };

  return {
    specs,
    ramGb,
    batteryMah,
    batteryUnit,
    storageGb,
    ssdGb,
    displayHz,
    displayInch,
  };
}

// Chuyển chuỗi số tiền tiếng Việt sang số nguyên VND
function parseVietnamesePrice(amountStr, unitStr) {
  const normalizedNum = Number(String(amountStr).replace(/\./g, '').replace(',', '.'));
  if (!Number.isFinite(normalizedNum) || normalizedNum <= 0) return null;
  const unit = String(unitStr || '').trim().toLowerCase();
  if (unit === 'tr' || unit === 'triệu' || unit === 'trieu' || unit === 'củ' || unit === 'cu' || unit === 'm') {
    return Math.round(normalizedNum * 1_000_000);
  }
  if (unit === 'k' || unit === 'nghìn' || unit === 'nghin' || unit === 'ngàn' || unit === 'ngan') {
    return Math.round(normalizedNum * 1_000);
  }
  if (normalizedNum >= 100_000) {
    return Math.round(normalizedNum);
  }
  return null;
}

// Phân tích vị trí sản phẩm tiếng Việt trong câu lệnh (đầu/thứ hai/thứ ba)
function extractPositions(lowerText) {
  const positions = [];
  if (/(?:hai|2)\s*(?:con|mẫu|chiếc|sản phẩm)?\s*đầu/.test(lowerText)) {
    return [1, 2];
  }
  if (/(?:ba|3)\s*(?:con|mẫu|chiếc|sản phẩm)?\s*đầu/.test(lowerText)) {
    return [1, 2, 3];
  }
  const pairMatch = lowerText.match(/(?:mẫu|con|số|chiếc)\s*([1-3])\s*(?:và|với|,)\s*(?:mẫu|con|số|chiếc)?\s*([1-3])/);
  if (pairMatch) {
    positions.push(Number(pairMatch[1]), Number(pairMatch[2]));
    return Array.from(new Set(positions));
  }
  if (/(?:thứ nhất|đầu tiên|mẫu đầu|con đầu|số 1|mẫu 1|con 1)/.test(lowerText)) positions.push(1);
  if (/(?:thứ hai|thứ 2|mẫu 2|con 2|số 2)/.test(lowerText)) positions.push(2);
  if (/(?:thứ ba|thứ 3|mẫu 3|con 3|số 3)/.test(lowerText)) positions.push(3);
  return Array.from(new Set(positions));
}

// Xác định nhóm con bên trong danh mục Laptop (laptop thật, tablet/iPad hoặc màn hình)
export function detectLaptopSubType(text) {
  const lower = typeof text === 'string' ? text.toLowerCase() : '';
  if (/(?:máy tính bảng|may tinh bang|tablet|ipad)/.test(lower)) return 'tablet';
  if (/(?:màn hình|man hinh|monitor)/.test(lower)) return 'monitor';
  if (/(?:laptop|máy tính xách tay|may tinh xach tay|macbook|ultrabook|thinkpad|vivobook|zenbook|ideapad|inspiron|xps|pavilion|legion)/.test(lower)) {
    return 'laptop';
  }
  return null;
}

const TABLET_NAME_REGEX = /\b(?:ipad|tablet|galaxy\s+tab|máy\s+tính\s+bảng)\b/i;
const MONITOR_NAME_REGEX = /(?:màn\s+hình|monitor|ultrasharp|odyssey|(?:2[1-9]|3[0-9]|4[0-9])(?:\.\d)?\s*inch(?:es)?\b)/i;

// Lọc sản phẩm trong danh mục Laptop theo đúng nhóm con (tránh lẫn iPad/Màn hình khi hỏi laptop)
export function filterByLaptopSubType(products, subType) {
  if (!Array.isArray(products) || products.length === 0 || !subType) return products;
  let filtered = products;
  if (subType === 'tablet') {
    filtered = products.filter((p) => TABLET_NAME_REGEX.test(String(p?.name || '')));
  } else if (subType === 'monitor') {
    filtered = products.filter((p) => MONITOR_NAME_REGEX.test(String(p?.name || '')));
  } else if (subType === 'laptop') {
    filtered = products.filter(
      (p) => !TABLET_NAME_REGEX.test(String(p?.name || '')) && !MONITOR_NAME_REGEX.test(String(p?.name || '')),
    );
  }
  return filtered.length > 0 ? filtered : products;
}

// Bộ trích xuất luật tiếng Việt giúp nhận diện lệnh nhanh và bổ trợ bộ lọc cho LLM
export function extractRuleFilters(text) {
  const raw = typeof text === 'string' ? text.trim() : '';
  const lower = raw.toLowerCase();

  const set = {};
  const clear = [];
  let quickIntent = null;
  let positions = [];
  let quantity = 1;

  // Nhận diện lệnh đặt lại ngữ cảnh trò chuyện (có dấu và không dấu)
  if (/^(?:reset|bắt đầu lại|bat dau lai|làm mới|lam moi|xóa bộ lọc|xoa bo loc|tìm lại từ đầu|tim lai tu dau)\b/i.test(lower)) {
    return { quickIntent: 'reset', set: {}, clear: [], positions: [], quantity: 1 };
  }

  // Nhận diện câu chào ngắn gọn (có dấu và không dấu)
  if (/^(?:xin\s+chào|xin\s+chao|chào\s+bạn|chao\s+ban|chào\s+shop|chao\s+shop|chào|chao|hello|hi|alo)[!.,?\s]*$/i.test(lower)) {
    return { quickIntent: 'greet', set: {}, clear: [], positions: [], quantity: 1 };
  }

  // Nhận diện yêu cầu tra cứu đơn hàng cá nhân (có dấu và không dấu)
  if (
    /(?:đơn hàng của tôi|don hang cua toi|đơn hàng của mình|don hang cua minh|đơn của tôi|don cua toi|đơn của mình|don cua minh|kiểm tra đơn|kiem tra don|tra cứu đơn|tra cuu don|xem đơn hàng|xem don hang|lịch sử đơn|lich su don)/.test(
      lower,
    ) ||
    (/(?:đơn|don)/.test(lower) && /(?:tới đâu|toi dau|trạng thái|trang thai|giao chưa|giao chua)/.test(lower))
  ) {
    return { quickIntent: 'my_orders', set: {}, clear: [], positions: [], quantity: 1 };
  }

  // Nhận diện câu hỏi chính sách chưa có nguồn xác nhận (có dấu và không dấu)
  if (
    /(?:bảo hành|bao hanh|đổi trả|doi tra|hoàn tiền|hoan tien|trả góp|tra gop|phí vận chuyển|phi van chuyen|thời gian giao hàng|thoi gian giao hang|giao hàng|giao hang)/.test(
      lower,
    )
  ) {
    return { quickIntent: 'policy', set: {}, clear: [], positions: [], quantity: 1 };
  }

  positions = extractPositions(lower);

  // Nhận diện lệnh thêm vào giỏ theo vị trí sản phẩm (gồm cả cụm có danh từ chen giữa)
  const hasCartIntentPhrase =
    /(?:thêm vào giỏ|them vao gio|bỏ vào giỏ|bo vao gio|cho vào giỏ|cho vao gio|thêm con|them con|thêm mẫu|them mau|mua con|mua mẫu|mua mau)/.test(lower) ||
    /(?:^|[\s,.;!?])(?:thêm|them|bỏ|bo|cho|đưa|dua|lấy|lay|mua)\s+[\s\S]{0,40}(?:vào giỏ|vao gio|giỏ hàng|gio hang)/.test(lower);
  if (hasCartIntentPhrase) {
    quickIntent = 'cart_preview';
    const qtyMatch = lower.match(/(?:số lượng|so luong|sl|mua|thêm|them)\s*(\d+)\s*(?:cái|cai|chiếc|chiec|máy|may|con|sản phẩm|san pham)?/);
    if (qtyMatch) {
      const parsedQty = Number(qtyMatch[1]);
      if (Number.isInteger(parsedQty) && parsedQty >= 1 && parsedQty <= 20) {
        quantity = parsedQty;
      }
    }
  } else if (/(?:so sánh|so sanh|so hai|so 2|so ba|so 3|đối chiếu|doi chieu)/.test(lower)) {
    quickIntent = 'compare';
  }

  // Nhận diện yêu cầu xóa giới hạn giá (có dấu và không dấu)
  if (/(?:bỏ giới hạn giá|bo gioi han gia|không giới hạn giá|khong gioi han gia|bỏ lọc giá|bo loc gia|mọi mức giá|moi muc gia)/.test(lower)) {
    clear.push('minPrice', 'maxPrice', 'maxPriceExclusive');
  } else {
    // Bắt khoảng giá từ X đến Y (có dấu và không dấu)
    const rangeRegex =
      /(?:(?:từ|tu)\s*)?(\d+(?:[.,]\d+)?)\s*(tr|triệu|trieu|củ|cu|k|nghìn|nghin|ngàn|ngan|đ|vnd)?\s*(?:đến|den|tới|toi|-|–)\s*(\d+(?:[.,]\d+)?)\s*(tr|triệu|trieu|củ|cu|k|nghìn|nghin|ngàn|ngan|đ|vnd)/i;
    const rangeMatch = lower.match(rangeRegex);
    if (rangeMatch) {
      const unitFallback = rangeMatch[2] || rangeMatch[4];
      const minVal = parseVietnamesePrice(rangeMatch[1], unitFallback);
      const maxVal = parseVietnamesePrice(rangeMatch[3], rangeMatch[4]);
      if (minVal !== null && maxVal !== null && minVal <= maxVal) {
        set.minPrice = minVal;
        set.maxPrice = maxVal;
        set.maxPriceExclusive = false;
      }
    } else {
      // Bắt ngưỡng giá dưới (loại trừ biên trên, hỗ trợ không dấu)
      const belowRegex =
        /(?:dưới|duoi|nhỏ hơn|nho hon|ít hơn|it hon|<)\s*(\d+(?:[.,]\d+)?)\s*(tr|triệu|trieu|củ|cu|k|nghìn|nghin|ngàn|ngan|đ|vnd)/i;
      const belowMatch = lower.match(belowRegex);
      if (belowMatch) {
        const maxVal = parseVietnamesePrice(belowMatch[1], belowMatch[2]);
        if (maxVal !== null) {
          set.maxPrice = maxVal;
          set.maxPriceExclusive = true;
        }
      } else {
        // Bắt ngưỡng giá tối đa / không quá (bao gồm biên trên, hỗ trợ không dấu)
        const maxRegex =
          /(?:tối đa|toi da|không quá|khong qua|không vượt quá|khong vuot qua|<=|tầm|tam|khoảng|khoang|trong tầm|trong tam|ngân sách|ngan sach)\s*(\d+(?:[.,]\d+)?)\s*(tr|triệu|trieu|củ|cu|k|nghìn|nghin|ngàn|ngan|đ|vnd)/i;
        const maxMatch = lower.match(maxRegex);
        if (maxMatch) {
          const maxVal = parseVietnamesePrice(maxMatch[1], maxMatch[2]);
          if (maxVal !== null) {
            set.maxPrice = maxVal;
            set.maxPriceExclusive = false;
          }
        }
      }

      // Bắt ngưỡng giá tối thiểu (hỗ trợ không dấu)
      const minRegex =
        /(?:trên|tren|từ|tu|tối thiểu|toi thieu|>=)\s*(\d+(?:[.,]\d+)?)\s*(tr|triệu|trieu|củ|cu|k|nghìn|nghin|ngàn|ngan|đ|vnd)(?:\s*(?:trở lên|tro len))?/i;
      const minMatch = lower.match(minRegex);
      if (minMatch && set.maxPrice === undefined) {
        const minVal = parseVietnamesePrice(minMatch[1], minMatch[2]);
        if (minVal !== null) {
          set.minPrice = minVal;
        }
      }
    }
  }

  // Bắt sắp xếp theo giá (có dấu và không dấu)
  if (/(?:rẻ nhất|re nhat|giá thấp nhất|gia thap nhat|giá rẻ trước|gia re truoc)/.test(lower)) {
    set.sortBy = 'price_asc';
  } else if (/(?:đắt nhất|dat nhat|giá cao nhất|gia cao nhat)/.test(lower)) {
    set.sortBy = 'price_desc';
  }

  // Bắt danh mục thật của cửa hàng (Điện thoại, Laptop, Phụ kiện, hỗ trợ không dấu)
  if (/(?:điện thoại|dien thoai|smartphone|iphone|di động|di dong)/.test(lower)) {
    set.category = 'Điện thoại';
  } else if (/(?:laptop|máy tính xách tay|may tinh xach tay|macbook|ultrabook|máy tính bảng|may tinh bang|tablet|ipad|màn hình|man hinh|monitor)/.test(lower)) {
    set.category = 'Laptop';
  } else if (/(?:phụ kiện|phu kien|tai nghe|airpods|chuột|chuot|bàn phím|ban phim|sạc dự phòng|sac du phong|củ sạc|cu sac|cáp sạc|cap sac|ổ cứng|o cung|ssd rời|ssd roi)/.test(lower)) {
    set.category = 'Phụ kiện';
  }

  // Bắt hãng bị loại trừ và hãng được chọn (có dấu và không dấu)
  const excludedBrands = [];
  const matchedBrands = [];
  for (const brand of KNOWN_BRANDS) {
    const escaped = brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const excludeRegex = new RegExp(
      `(?:trừ|tru|không lấy|khong lay|không mua|khong mua|không phải|khong phai|bỏ qua|bo qua|loại trừ|loai tru|tránh|tranh|không muốn|khong muon|bỏ hãng|bo hang)\\s+${escaped}\\b`,
      'i',
    );
    if (excludeRegex.test(raw)) {
      excludedBrands.push(brand);
      continue;
    }
    const includeRegex = new RegExp(`\\b${escaped}\\b`, 'i');
    if (includeRegex.test(raw)) {
      matchedBrands.push(brand);
    }
  }
  if (excludedBrands.length > 0) {
    set.excludedBrands = excludedBrands;
  }
  if (matchedBrands.length === 1) {
    set.brand = matchedBrands[0];
  }

  // Bắt yêu cầu RAM tối thiểu
  const ramRegex = /(?:ram\s*(?:ít nhất|từ|>=|tối thiểu)?\s*(\d+)\s*gb|(\d+)\s*gb\s*ram)/i;
  const ramMatch = lower.match(ramRegex);
  if (ramMatch) {
    const ramVal = Number(ramMatch[1] || ramMatch[2]);
    if (Number.isInteger(ramVal) && ramVal >= 2 && ramVal <= 128) {
      set.minRamGb = ramVal;
    }
  }

  // Bắt các nhu cầu sử dụng (hỗ trợ cả có dấu và không dấu)
  const needs = [];
  if (
    /(?:chơi game|choi game|gaming|đồ họa|do hoa|render|hiệu năng|hieu nang|cấu hình mạnh|cau hinh manh|cấu hình khủng|cau hinh khung|cấu hình cao|cau hinh cao|máy mạnh|may manh|chip mạnh|chip manh|lập trình|lap trinh)/.test(
      lower,
    )
  ) {
    needs.push('performance');
  }
  if (/(?:pin trâu|pin lớn|pin khỏe|pin lâu|dùng cả ngày)/.test(lower)) {
    needs.push('battery');
  }
  if (/(?:màn hình đẹp|màn đẹp|120hz|oled|amoled|màn hình lớn|màn to)/.test(lower)) {
    needs.push('display');
  }
  if (/(?:nhiều bộ nhớ|dung lượng lớn|lưu trữ lớn|ổ cứng lớn)/.test(lower)) {
    needs.push('storage');
  }
  if (/(?:tiết kiệm|giá rẻ|sinh viên|bình dân|học sinh)/.test(lower)) {
    needs.push('budget');
  }
  if (needs.length > 0) {
    set.needs = needs;
  }

  // Bắt yêu cầu chỉ lấy sản phẩm còn hàng
  if (/(?:còn hàng|sẵn hàng|có sẵn)/.test(lower)) {
    set.inStockOnly = true;
  }

  // Nhận diện yêu cầu liệt kê chung cả danh mục (người dùng muốn xem danh sách ngay, không cần hỏi lại)
  const isBroadListingQuery =
    /(?:có những|co nhung|đang có|dang co|đag có|dag co|shop có|shop co|bán những|ban nhung|xem tất cả|xem tat ca|liệt kê|liet ke|gợi ý đại|goi y dai|loại nào cũng được|loai nao cung duoc|mẫu nào cũng được|mau nao cung duoc|bán chạy|ban chay|nổi bật|noi bat)/.test(
      lower,
    ) &&
    /(?:nào|nao|gì|gi|tất cả|tat ca|danh sách|danh sach|đại|dai|cũng được|cung duoc|bán chạy|ban chay|nổi bật|noi bat)/.test(
      lower,
    );
  const hasNewNarrowFilter =
    set.brand !== undefined ||
    set.excludedBrands !== undefined ||
    set.minPrice !== undefined ||
    set.maxPrice !== undefined ||
    set.minRamGb !== undefined ||
    set.needs !== undefined;
  if (isBroadListingQuery && !hasNewNarrowFilter) {
    clear.push('brand', 'excludedBrands', 'minPrice', 'maxPrice', 'maxPriceExclusive', 'minRamGb', 'q', 'needs', 'sortBy');
  }

  // Nhận diện người dùng đã nêu mục đích sử dụng cụ thể (kể cả ngoài 5 nhóm NEED_MAP như chụp ảnh, văn phòng)
  const hasUseCaseMention =
    needs.length > 0 ||
    /(?:chụp ảnh|chup anh|camera|quay phim|văn phòng|van phong|học tập|hoc tap|làm việc|lam viec|mỏng nhẹ|mong nhe|nhỏ gọn|nho gon|thiết kế đẹp|thiet ke dep|bền|ben|sang trọng|sang trong)/.test(
      lower,
    );

  // Nhận diện câu hỏi có nhắc tên dòng sản phẩm cụ thể (không cần hỏi lại loại thiết bị)
  const hasExplicitProductHint =
    set.category !== undefined ||
    set.brand !== undefined ||
    /(?:galaxy|redmi|poco|pixel|thinkpad|ideapad|vivobook|zenbook|legion|inspiron|xps|pavilion|surface|buds|watch|pencil|hub|dock|ssd|ram|chip|màn hình|man hinh)/.test(
      lower,
    );

  // Nhận diện câu hỏi tìm kiếm mới độc lập (không phải câu lọc tiếp trên kết quả cũ)
  const isRefinementQuery =
    clear.length > 0 ||
    excludedBrands.length > 0 ||
    /(?:trừ|tru|ngoại trừ|ngoai tru|chỉ lấy|chi lay|chỉ\s+\w+\s+thôi|chi\s+\w+\s+thoi|rẻ hơn|re hon|đắt hơn|dat hon|mạnh hơn|manh hon|tốt hơn|tot hon|còn con nào|con con nao|còn máy nào|con may nao|mẫu khác|mau khac|con khác|con khac|thêm tiêu chí|them tieu chi|đổi sang hãng|doi sang hang|bỏ giới hạn|bo gioi han)/.test(
      lower,
    );
  const isStandaloneNewQuery =
    !isRefinementQuery &&
    quickIntent === null &&
    /(?:tôi muốn mua|toi muon mua|mình muốn mua|minh muon mua|em muốn mua|em muon mua|tôi cần tìm|toi can tim|mình cần tìm|minh can tim|tư vấn cho mình|tu van cho minh|tư vấn cho tôi|tu van cho toi|gợi ý cho mình|goi y cho minh|tìm cho mình|tim cho minh|tìm cho tôi|tim cho toi|shop có bán|shop co ban)/.test(
      lower,
    );

  return {
    quickIntent,
    set,
    clear: Array.from(new Set(clear)),
    resetFilters: isStandaloneNewQuery,
    isRefinement: isRefinementQuery,
    isBroadListing: isBroadListingQuery,
    hasUseCaseMention,
    hasExplicitProductHint,
    laptopSubType: detectLaptopSubType(lower),
    positions,
    quantity,
  };
}

// Gộp bộ lọc cũ với thay đổi mới (set/clear), hỗ trợ reset hoàn toàn khi chuyển chủ đề hoặc đổi danh mục
export function mergeFilters(prev = {}, set = {}, clear = [], { resetPrevious = false } = {}) {
  const prevObj = prev && typeof prev === 'object' ? prev : {};
  const isCategorySwitched = Boolean(set?.category && prevObj.category && set.category !== prevObj.category);
  const next = resetPrevious || isCategorySwitched ? {} : { ...prevObj };

  if (Array.isArray(clear)) {
    for (const key of clear) {
      delete next[key];
    }
  }

  if (set && typeof set === 'object') {
    const hasNewMaxPrice = set.maxPrice !== null && set.maxPrice !== undefined;
    const hasExplicitExclusive = set.maxPriceExclusive !== null && set.maxPriceExclusive !== undefined;

    for (const [key, value] of Object.entries(set)) {
      if (value === null || value === undefined) continue;
      if (key === 'excludedBrands' && Array.isArray(value)) {
        const merged = Array.from(new Set([...(Array.isArray(next.excludedBrands) ? next.excludedBrands : []), ...value]));
        if (merged.length > 0) next.excludedBrands = merged;
        continue;
      }
      next[key] = value;
    }

    // Khi cập nhật maxPrice mới mà không truyền maxPriceExclusive, đặt lại về false để không kế thừa cờ cũ
    if (hasNewMaxPrice && !hasExplicitExclusive) {
      next.maxPriceExclusive = false;
    }
  }

  // Không giữ maxPriceExclusive nếu không có maxPrice
  if (next.maxPrice === undefined || next.maxPrice === null) {
    delete next.maxPriceExclusive;
  }

  // Bỏ brand nếu hãng đó vừa bị đưa vào danh sách loại trừ
  if (next.brand && Array.isArray(next.excludedBrands)) {
    const excludedLower = next.excludedBrands.map((b) => String(b).toLowerCase());
    if (excludedLower.includes(String(next.brand).toLowerCase())) {
      delete next.brand;
    }
  }

  return next;
}

// Xếp hạng sản phẩm tất định theo nhu cầu, đánh giá, giá và _id
export function rankProductsDeterministic(products, filters = {}) {
  const needs = Array.isArray(filters.needs) ? filters.needs : [];
  const sortBy = filters.sortBy || null;

  const scored = products.map((product) => {
    const parsedSpecs = extractAllowedSpecs(product.specs);
    let matchedNeeds = 0;
    for (const need of needs) {
      const checker = NEED_MAP[need];
      if (checker && checker(parsedSpecs, product)) {
        matchedNeeds += 1;
      }
    }
    return {
      product,
      parsedSpecs,
      isAvailable: product.isActive !== false && Number(product.stock ?? 1) > 0 ? 1 : 0,
      matchedNeeds,
      hasRating: Number(product.ratingCount || 0) > 0 ? 1 : 0,
      ratingAvg: Number(product.ratingAvg || 0),
      ratingCount: Number(product.ratingCount || 0),
      price: Number(product.price || 0),
      idStr: String(product._id),
    };
  });

  scored.sort((a, b) => {
    // Luôn ưu tiên sản phẩm còn hàng lên trước sản phẩm hết hàng
    if (a.isAvailable !== b.isAvailable) return b.isAvailable - a.isAvailable;

    if (sortBy === 'price_asc') {
      if (a.price !== b.price) return a.price - b.price;
    } else if (sortBy === 'price_desc') {
      if (a.price !== b.price) return b.price - a.price;
    }

    if (a.matchedNeeds !== b.matchedNeeds) return b.matchedNeeds - a.matchedNeeds;
    if (a.hasRating !== b.hasRating) return b.hasRating - a.hasRating;
    if (a.ratingAvg !== b.ratingAvg) return b.ratingAvg - a.ratingAvg;
    if (a.ratingCount !== b.ratingCount) return b.ratingCount - a.ratingCount;
    if (a.price !== b.price) return a.price - b.price;
    return a.idStr.localeCompare(b.idStr);
  });

  return scored.map((entry) => entry.product);
}

// Xác định URL ảnh đại diện công khai cho thẻ sản phẩm
function resolveCardImage(product) {
  if (product.imageId) return `/api/images/${product.imageId}`;
  if (Array.isArray(product.images) && product.images[0]) return product.images[0];
  if (product.image) return product.image;
  return null;
}

// Dựng thẻ sản phẩm từ bản ghi MongoDB thật (không trừ reservedStock)
export function buildProductCard(product, { isTopPick = false, reason = '', checkedAt = new Date().toISOString() } = {}) {
  const { specs } = extractAllowedSpecs(product.specs);
  const facts = ALLOWED_SPEC_KEYS.filter((key) => Boolean(specs[key])).map((key) => ({
    label: key,
    value: specs[key],
  }));

  const available = product.isActive === true && Number(product.stock) > 0;
  const safeReason = typeof reason === 'string' ? sanitizeDescription(reason, 220) : '';

  return {
    productId: String(product._id),
    name: product.name,
    slug: product.slug || '',
    brand: product.brand || '',
    price: Number(product.price) || 0,
    available,
    image: resolveCardImage(product),
    ratingAvg: Number(product.ratingAvg || 0),
    ratingCount: Number(product.ratingCount || 0),
    isTopPick: Boolean(isTopPick),
    reason: safeReason,
    facts,
    specs,
    checkedAt,
  };
}

// Định dạng số tiền VND ngắn gọn cho bảng so sánh phía backend
function formatVndSimple(amount) {
  return `${Math.round(Number(amount) || 0).toLocaleString('vi-VN')} ₫`;
}

// Dựng bảng so sánh sản phẩm cùng tiêu chí và tính chênh lệch khi cùng đơn vị
export function compareProducts(products) {
  const list = Array.isArray(products) ? products.slice(0, 3) : [];
  if (list.length < 2) {
    return null;
  }

  const parsedList = list.map((p) => ({
    product: p,
    parsed: extractAllowedSpecs(p.specs),
  }));

  const columns = list.map((p) => ({
    productId: String(p._id),
    name: p.name,
    slug: p.slug || '',
    price: Number(p.price) || 0,
    available: p.isActive === true && Number(p.stock) > 0,
  }));

  const rows = [];

  // Hàng giá bán và độ chênh lệch
  const prices = list.map((p) => Number(p.price) || 0);
  const minPrice = Math.min(...prices);
  const maxPrice = Math.max(...prices);
  rows.push({
    criterion: 'Giá',
    values: prices.map((v) => formatVndSimple(v)),
    diffNote: maxPrice > minPrice ? `Chênh lệch ${formatVndSimple(maxPrice - minPrice)}` : 'Bằng nhau',
  });

  // Hàng tình trạng còn hàng
  rows.push({
    criterion: 'Tình trạng',
    values: list.map((p) => (p.isActive === true && Number(p.stock) > 0 ? 'Còn hàng' : 'Hết hàng')),
    diffNote: null,
  });

  // Các hàng thông số thuộc allowlist 6 khóa (ẩn hàng nếu tất cả sản phẩm đều trống)
  for (const key of ALLOWED_SPEC_KEYS) {
    const hasAnyValue = parsedList.some(({ parsed }) => Boolean(parsed.specs[key]));
    if (!hasAnyValue) continue;

    const values = parsedList.map(({ parsed }) => parsed.specs[key] || 'Chưa có thông tin');
    let diffNote = null;

    if (key === 'RAM') {
      const nums = parsedList.map(({ parsed }) => parsed.ramGb);
      if (nums.every((n) => n !== null)) {
        const diff = Math.max(...nums) - Math.min(...nums);
        diffNote = diff > 0 ? `Chênh lệch ${diff} GB` : 'Bằng nhau';
      }
    } else if (key === 'Pin') {
      const units = parsedList.map(({ parsed }) => parsed.batteryUnit);
      const allMah = units.every((u) => u === 'mAh') && parsedList.every(({ parsed }) => parsed.batteryMah !== null);
      if (allMah) {
        const nums = parsedList.map(({ parsed }) => parsed.batteryMah);
        const diff = Math.max(...nums) - Math.min(...nums);
        if (diff > 0) {
          diffNote = `Chênh lệch ${diff.toLocaleString('vi-VN')} mAh`;
        } else {
          const uniqueRaw = new Set(parsedList.map(({ parsed }) => String(parsed.specs.Pin || '').trim().toLowerCase()));
          diffNote = uniqueRaw.size > 1 ? 'Cùng dung lượng mAh' : 'Bằng nhau';
        }
      }
    } else if (key === 'Bộ nhớ' || key === 'SSD') {
      const nums = parsedList.map(({ parsed }) => (key === 'Bộ nhớ' ? parsed.storageGb : parsed.ssdGb));
      if (nums.every((n) => n !== null)) {
        const diff = Math.max(...nums) - Math.min(...nums);
        diffNote = diff > 0 ? `Chênh lệch ${diff} GB` : 'Bằng nhau';
      }
    } else if (key === 'Màn hình') {
      const hzList = parsedList.map(({ parsed }) => parsed.displayHz);
      if (hzList.every((n) => n !== null)) {
        const diff = Math.max(...hzList) - Math.min(...hzList);
        if (diff > 0) diffNote = `Tần số quét chênh ${diff} Hz`;
      }
    }

    rows.push({ criterion: key, values, diffNote });
  }

  return { columns, rows };
}

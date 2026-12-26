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
  'Google',
  'OnePlus',
  'Honor',
  'Huawei',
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
  'Razer',
  'Beats',
  'JBL',
  'Marshall',
  'Ugreen',
  'Amazon',
  'WD',
  'SanDisk',
  'Silicon Power',
];

// Nhãn tiếng Việt cho từng nhóm con sản phẩm để hiển thị phản hồi tự nhiên
export const SUBTYPE_LABELS = {
  laptop: 'laptop',
  tablet: 'máy tính bảng',
  monitor: 'màn hình',
  headphone: 'tai nghe',
  speaker: 'loa',
  mouse: 'chuột',
  keyboard: 'bàn phím',
  watch: 'đồng hồ thông minh',
  charger: 'củ sạc / bộ sạc',
  powerbank: 'sạc dự phòng',
  storage: 'ổ cứng / SSD',
  case: 'ốp lưng',
  hub: 'hub chuyển đổi',
  stylus: 'bút cảm ứng',
  selfie_camera: 'phụ kiện quay chụp / selfie',
};

export const ACCESSORY_SUBTYPE_KEYS = new Set([
  'headphone',
  'speaker',
  'mouse',
  'keyboard',
  'watch',
  'charger',
  'powerbank',
  'storage',
  'case',
  'hub',
  'stylus',
  'selfie_camera',
]);

// Bản đồ tiêu chí nhu cầu sang hàm kiểm tra bằng chứng từ thông số sản phẩm
export const NEED_MAP = {
  performance: (parsedSpecs, product) => {
    const hasStrongRam = parsedSpecs.ramGb !== null && parsedSpecs.ramGb >= 12;
    const cpu = String(parsedSpecs.specs['Vi xử lý'] || '').toLowerCase();
    const hasStrongCpu = /(a17|a18|m1|m2|m3|m4|snapdragon\s*8|dimensity\s*9|core\s*i7|core\s*i9|ultra\s*7|ultra\s*9|ryzen\s*7|ryzen\s*9)/i.test(
      cpu,
    );
    const isGamingProduct = /\bgaming\b/i.test(String(product.name || ''));
    return hasStrongRam || hasStrongCpu || isGamingProduct || Number(product.price) >= 20_000_000;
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

// Chuẩn hóa chuỗi tiếng Việt về chữ thường không dấu để so khớp từ khóa linh hoạt
export function normalizeVietnameseText(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

// Chuyển chuỗi số tiền tiếng Việt sang số nguyên VND (hỗ trợ cả lỗi gõ dấu như triuệ và số thập phân 1.5tr)
function parseVietnamesePrice(amountStr, unitStr, decimalSuffix = '') {
  const rawAmount = String(amountStr || '').trim();
  const isThousandsSeparated = /^\d{1,3}(?:\.\d{3})+$/.test(rawAmount);
  let normalizedNum;

  if (decimalSuffix && /^\d+$/.test(rawAmount)) {
    normalizedNum = Number(`${rawAmount}.${decimalSuffix}`);
  } else if (isThousandsSeparated) {
    normalizedNum = Number(rawAmount.replace(/\./g, ''));
  } else {
    normalizedNum = Number(rawAmount.replace(',', '.'));
  }

  if (!Number.isFinite(normalizedNum) || normalizedNum <= 0) return null;
  const unit = String(unitStr || '').trim().toLowerCase();

  // Nhận diện các biến thể đơn vị triệu (gồm lỗi gõ Telex phổ biến như triuệ, triue, triêụ)
  if (/^(?:tr(?:i(?:ệu|eu|uệ|ue|êụ|eụ)|ệu|ịu)?|củ|cu|m)$/.test(unit)) {
    return Math.round(normalizedNum * 1_000_000);
  }
  if (/^(?:k|nghìn|nghin|ngàn|ngan)$/.test(unit)) {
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

const LAPTOP_QUERY_REGEX =
  /(?:laptop|máy\s+tính\s+xách\s+tay|may\s+tinh\s+xach\s+tay|macbook|ultrabook|thinkpad|vivobook|zenbook|ideapad|inspiron|\bxps\b|pavilion|legion)/i;
const TABLET_QUERY_REGEX = /(?:máy\s+tính\s+bảng|may\s+tinh\s+bang|\btablet\b|\bipad\b|galaxy\s+tab)/i;
const MONITOR_EXPLICIT_QUERY_REGEX =
  /(?:màn\s+hình\s+(?:rời|roi|máy\s+tính|may\s+tinh|gaming|đồ\s+họa|do\s+hoa|văn\s+phòng|van\s+phong|cong|phẳng|phang|cho\s+laptop|cho\s+macbook|\d{2}(?:\.\d)?\s*inch)|man\s+hinh\s+(?:roi|may\s+tinh|gaming|cong|\d{2}(?:\.\d)?\s*inch)|\bmonitor\b|ultrasharp|odyssey)/i;
const MONITOR_GENERIC_QUERY_REGEX = /(?:màn\s+hình|man\s+hinh)/i;
const PHONE_QUERY_REGEX = /(?:điện\s+thoại|dien\s+thoai|smartphone|iphone|di\s+động|di\s+dong)/i;

// Xác định nhóm con bên trong danh mục Laptop (laptop thật, tablet/iPad hoặc màn hình)
export function detectLaptopSubType(text) {
  const lower = typeof text === 'string' ? text.toLowerCase() : '';
  if (TABLET_QUERY_REGEX.test(lower)) return 'tablet';
  if (MONITOR_EXPLICIT_QUERY_REGEX.test(lower)) return 'monitor';
  if (LAPTOP_QUERY_REGEX.test(lower)) return 'laptop';
  if (MONITOR_GENERIC_QUERY_REGEX.test(lower) && !PHONE_QUERY_REGEX.test(lower)) {
    return 'monitor';
  }
  return null;
}

const TABLET_NAME_REGEX = /\b(?:ipad|tablet|galaxy\s+tab|máy\s+tính\s+bảng)\b/i;
const MONITOR_NAME_REGEX = /(?:màn\s+hình|monitor|ultrasharp|odyssey|(?:2[1-9]|3[0-9]|4[0-9])(?:\.\d)?\s*inch(?:es)?\b)/i;

// Lọc sản phẩm trong danh mục Laptop theo đúng nhóm con (nghiêm ngặt, không rò rỉ sang nhóm khác)
export function filterByLaptopSubType(products, subType) {
  if (!Array.isArray(products) || products.length === 0 || !subType) return products;
  if (subType === 'tablet') {
    return products.filter((p) => TABLET_NAME_REGEX.test(String(p?.name || '')));
  }
  if (subType === 'monitor') {
    return products.filter((p) => MONITOR_NAME_REGEX.test(String(p?.name || '')));
  }
  if (subType === 'laptop') {
    return products.filter(
      (p) => !TABLET_NAME_REGEX.test(String(p?.name || '')) && !MONITOR_NAME_REGEX.test(String(p?.name || '')),
    );
  }
  return products;
}

// Mẫu regex nhận diện 12 nhóm phụ kiện phổ biến từ câu hỏi của khách hàng (Việt có dấu, không dấu và tiếng Anh)
const ACCESSORY_QUERY_PATTERNS = {
  headphone:
    /(?:tai\s+nghe|airpods?|earbuds?|earphones?|headphones?|headset|true\s+wireless|\btws\b|galaxy\s+buds|\bbuds\s*\d|wf-?1000|wh-?1000|beats\s+flex)/i,
  speaker:
    /(?:\bloa\b|\bspeakers?\b|homepod|echo\s+plus|echo\s+dot|soundbar|jbl\s+(?:charge|flip|go|pulse|clip|boombox)|marshall\s+(?:acton|stanmore|emberton|willen))/i,
  mouse: /(?:chuột|chuot|\bmouse\b|mx\s+master|deathadder|superlight|viper\s+v\d)/i,
  keyboard: /(?:bàn\s+phím|ban\s+phim|keyboard|phím\s+cơ|phim\s+co|keychron)/i,
  watch:
    /(?:đồng\s+hồ|dong\s+ho|smartwatch|smart\s+watch|apple\s+watch|galaxy\s+watch|\bwatch\s+(?:series|ultra|se|\d))/i,
  powerbank:
    /(?:sạc\s+dự\s+phòng|sac\s+du\s+phong|pin\s+dự\s+phòng|pin\s+du\s+phong|pin\s+sạc\s+dự\s+phòng|pin\s+sac\s+du\s+phong|power\s*bank|powercore|battery\s+pack|magsafe\s+battery)/i,
  charger:
    /(?:củ\s+sạc|cu\s+sac|bộ\s+sạc|bo\s+sac|cáp\s+sạc|cap\s+sac|dây\s+sạc|day\s+sac|trạm\s+sạc|tram\s+sac|đế\s+sạc|de\s+sac|sạc\s+không\s+dây|sac\s+khong\s+day|sạc\s+gan|sac\s+gan|\bcharger\b|charging\s+station|adapter\s+sạc|adapter\s+sac|airpower|anker\s+prime|anker\s+maggo|\bmaggo\b)/i,
  storage:
    /(?:ổ\s+cứng|o\s+cung|hard\s+drive|\bhdd\b|ssd\s+(?:rời|roi|di\s+động|di\s+dong|gắn\s+ngoài|gan\s+ngoai|sata|nvme|portable|external|plus|\d+\s*(?:gb|tb))|t7\s+shield|gaming\s+drive|wd\s+\d+\s*tb|sandisk\s+ssd|silicon\s+power)/i,
  case:
    /(?:ốp\s+lưng|op\s+lung|\bốp\b|\bop\s+(?:iphone|điện\s+thoại|dien\s+thoai|samsung|silicone|magsafe)|silicone\s+case|phone\s+case|\bcase\s+(?:iphone|điện\s+thoại|dien\s+thoai|silicone|magsafe))/i,
  hub:
    /(?:hub\s+chuyển\s+đổi|hub\s+chuyen\s+doi|cổng\s+chuyển|cong\s+chuyen|bộ\s+chuyển\s+đổi|bo\s+chuyen\s+doi|\bhub\b|\bdock\b|docking|revodok|usb-?c\s+hub|type-?c\s+hub)/i,
  stylus: /(?:bút\s+cảm\s+ứng|but\s+cam\s+ung|apple\s+pencil|\bpencil\b|stylus|bút\s+ipad|but\s+ipad|bút\s+vẽ|but\s+ve)/i,
  selfie_camera:
    /(?:gậy\s+selfie|gay\s+selfie|gậy\s+chụp\s+ảnh|gay\s+chup\s+anh|gậy\s+tự\s+sướng|gay\s+tu\s+suong|đèn\s+selfie|den\s+selfie|đèn\s+livestream|den\s+livestream|selfie|monopod|tripod|chân\s+máy|chan\s+may|pedestal|studio\s+camera)/i,
};

// Mẫu regex phân loại từng sản phẩm trong danh mục Phụ kiện dựa trên tên sản phẩm thật
const ACCESSORY_NAME_PATTERNS = {
  headphone: /(?:tai\s+nghe|airpods?|earbuds?|earphones?|headphones?|headset|\bbuds\d*\b|wf-?1000|wh-?1000|beats\s+flex)/i,
  speaker: /(?:\bloa\b|\bspeakers?\b|homepod|\becho\s+plus\b|\becho\s+dot\b|soundbar|marshall\s+acton|jbl\s+charge)/i,
  mouse: /(?:chuột|chuot|\bmouse\b|mx\s+master|deathadder|superlight)/i,
  keyboard: /(?:bàn\s+phím|ban\s+phim|keyboard|keychron)/i,
  watch: /(?:đồng\s+hồ|dong\s+ho|smartwatch|smart\s+watch|\bwatch\b)/i,
  powerbank: /(?:sạc\s+dự\s+phòng|sac\s+du\s+phong|pin\s+dự\s+phòng|pin\s+du\s+phong|power\s*bank|powercore|battery\s+pack)/i,
  charger:
    /(?:củ\s+sạc|cu\s+sac|bộ\s+sạc|bo\s+sac|cáp\s+sạc|cap\s+sac|dây\s+sạc|day\s+sac|trạm\s+sạc|tram\s+sac|đế\s+sạc|de\s+sac|sạc\s+nhanh|sạc\s+không\s+dây|\bcharger\b|airpower|\bmaggo\b)/i,
  storage: /(?:ổ\s+cứng|o\s+cung|\bssd\b|\bhdd\b|hard\s+drive|gaming\s+drive|t7\s+shield)/i,
  case: /(?:ốp\s+lưng|op\s+lung|\bcase\b|bao\s+da)/i,
  hub: /(?:\bhub\b|\bdock\b|chuyển\s+đổi|chuyen\s+doi|revodok)/i,
  stylus: /(?:bút\s+cảm\s+ứng|but\s+cam\s+ung|\bpencil\b|stylus)/i,
  selfie_camera: /(?:selfie|monopod|tripod|chân\s+máy|chan\s+may|pedestal|gậy\s+chụp|đèn\s+livestream)/i,
};

// Từ khóa nhận diện phụ kiện mở rộng ngoài 12 nhóm chính để không bị hiểu nhầm sang Điện thoại/Laptop
const GENERAL_EXTRA_ACCESSORY_REGEX =
  /(?:balo|ba\s+lô|ba\s+lo|túi\s+chống\s+sốc|tui\s+chong\s+soc|túi\s+đựng|tui\s+dung|giá\s+đỡ|gia\s+do|đế\s+tản\s+nhiệt|de\s+tan\s+nhiet|quạt\s+tản\s+nhiệt|quat\s+tan\s+nhiet|miếng\s+dán|mieng\s+dan|kính\s+cường\s+lực|kinh\s+cuong\s+luc|cường\s+lực|cuong\s+luc|dây\s+đeo|day\s+deo|\bwebcam\b|\bmicro\b|mic\s+thu\s+âm|mic\s+thu\s+am|thẻ\s+nhớ|the\s+nho|\brouter\b|bộ\s+phát\s+wifi|bo\s+phat\s+wifi|tay\s+cầm|tay\s+cam|gamepad|lót\s+chuột|lot\s+chuot|mousepad|pad\s+chuột|pad\s+chuot|cáp\s+hdmi|cap\s+hdmi|cáp\s+chuyển|cap\s+chuyen|dây\s+cáp|day\s+cap|ổ\s+cắm|o\s+cam)/i;

// Xác định nhóm phụ kiện cụ thể từ câu hỏi người dùng (xử lý ngữ cảnh để không nhầm với tính năng điện thoại/laptop)
export function detectAccessorySubType(text) {
  const lower = typeof text === 'string' ? text.toLowerCase() : '';
  if (!lower) return null;

  // Ưu tiên kiểm tra các nhóm rõ ràng và không chồng lấn trước
  if (ACCESSORY_QUERY_PATTERNS.headphone.test(lower)) return 'headphone';
  if (ACCESSORY_QUERY_PATTERNS.powerbank.test(lower)) return 'powerbank';
  if (ACCESSORY_QUERY_PATTERNS.watch.test(lower)) return 'watch';
  if (ACCESSORY_QUERY_PATTERNS.mouse.test(lower)) return 'mouse';
  if (ACCESSORY_QUERY_PATTERNS.keyboard.test(lower)) return 'keyboard';
  if (ACCESSORY_QUERY_PATTERNS.case.test(lower)) return 'case';
  if (ACCESSORY_QUERY_PATTERNS.hub.test(lower)) return 'hub';
  if (ACCESSORY_QUERY_PATTERNS.stylus.test(lower)) return 'stylus';
  if (ACCESSORY_QUERY_PATTERNS.selfie_camera.test(lower)) return 'selfie_camera';

  // Kiểm tra loa nhưng tránh nhầm câu hỏi về loa của điện thoại/laptop ("điện thoại loa to")
  const isDeviceSpeakerFeature =
    /(?:điện\s+thoại|dien\s+thoai|smartphone|laptop|macbook).*(?:\bloa\s+(?:to|hay|kép|kep|stereo|rõ|ro|ngon))/i.test(lower);
  if (!isDeviceSpeakerFeature && ACCESSORY_QUERY_PATTERNS.speaker.test(lower)) {
    return 'speaker';
  }

  // Kiểm tra củ sạc/bộ sạc và trường hợp ngắn gọn như "sạc iPhone", nhưng tránh "điện thoại sạc nhanh"
  if (ACCESSORY_QUERY_PATTERNS.charger.test(lower)) {
    return 'charger';
  }
  const hasShortChargerLead = /(?:^|[\s,;.!?])(?:mua|tìm|tim|cần|can|xem|bán|ban)?\s*(?:sạc|sac)\s+(?:nhanh\s+)?(?:cho\s+)?(?:iphone|samsung|macbook|laptop|ipad|điện\s+thoại|dien\s+thoai|type-?c|usb-?c)/i.test(
    lower,
  );
  if (hasShortChargerLead) {
    return 'charger';
  }

  // Kiểm tra ổ cứng/SSD nhưng tránh câu hỏi cấu hình SSD của laptop ("laptop SSD 512GB")
  const isLaptopSpecStorage =
    LAPTOP_QUERY_REGEX.test(lower) &&
    !/(?:rời|roi|di\s+động|di\s+dong|gắn\s+ngoài|gan\s+ngoai|cho\s+laptop|cho\s+macbook|portable|external)/i.test(lower);
  if (!isLaptopSpecStorage && (ACCESSORY_QUERY_PATTERNS.storage.test(lower) || /\bssd\b/i.test(lower))) {
    return 'storage';
  }

  return null;
}

// Lọc sản phẩm trong danh mục Phụ kiện theo đúng nhóm con (trả mảng rỗng khi không khớp, tuyệt đối không fallback nhầm)
export function filterByAccessorySubType(products, subType) {
  if (!Array.isArray(products) || products.length === 0 || !subType) return products;
  const pattern = ACCESSORY_NAME_PATTERNS[subType];
  if (!pattern) return products;

  return products.filter((product) => {
    const name = String(product?.name || '');
    if (subType === 'charger' && ACCESSORY_NAME_PATTERNS.powerbank.test(name)) {
      return false;
    }
    return pattern.test(name);
  });
}

// Từ đồng nghĩa thuộc tính Việt–Anh hỗ trợ lọc từ khóa cho sản phẩm có tên/mô tả tiếng Anh
const BILINGUAL_KEYWORD_SYNONYMS = [
  { phrase: 'chong on', alternatives: ['chong on', 'anc', 'noise cancellation', 'active noise'] },
  { phrase: 'chup tai', alternatives: ['chup tai', 'over ear'] },
  { phrase: 'nhet tai', alternatives: ['nhet tai', 'in ear', 'earbuds', 'earphones'] },
  { phrase: 'khong day', alternatives: ['khong day', 'wireless', 'bluetooth'] },
  { phrase: 'chong nuoc', alternatives: ['chong nuoc', 'khang nuoc', 'ip67', 'ip68', 'ip65', 'ip57', 'ip54', 'water'] },
];

// Từ nối nhỏ bỏ qua khi tách token tìm kiếm lớp 2 (tránh bỏ từ dễ trùng dấu như đế/đèn/đỡ/nhớ/dán)
const TOKEN_FILTER_GLUE_WORDS = new Set([
  'cua',
  'cho',
  'va',
  'voi',
  'thi',
  'la',
  'ma',
  'cac',
  'nhung',
  'mot',
  'duoc',
  'co',
  'khong',
  'nhe',
  'nha',
  'a',
]);

// Cụm từ ngữ cảnh/nhu cầu chung bị loại trước khi trích xuất tên phụ kiện mới (giữ nguyên dấu để không xóa nhầm giá đỡ/đế/đèn/thẻ nhớ)
const FALLBACK_STRIP_PHRASES_REGEX =
  /(?:cấu\s+hình\s+(?:mạnh|khủng|cao)|cau\s+hinh\s+(?:manh|khung|cao)|chơi\s+game|choi\s+game|đồ\s+họa|do\s+hoa|hiệu\s+năng|hieu\s+nang|lập\s+trình|lap\s+trinh|pin\s+(?:trâu|lớn|khỏe|lâu)|pin\s+(?:trau|lon|khoe|lau)|màn\s+hình\s+(?:đẹp|lớn|to)|man\s+hinh\s+(?:dep|lon|to)|chụp\s+ảnh|chup\s+anh|quay\s+phim|văn\s+phòng|van\s+phong|học\s+tập|hoc\s+tap|làm\s+việc|lam\s+viec|mỏng\s+nhẹ|mong\s+nhe|nhỏ\s+gọn|nho\s+gon|thiết\s+kế\s+đẹp|thiet\s+ke\s+dep|sang\s+trọng|sang\s+trong|tiết\s+kiệm|tiet\s+kiem|giá\s+(?:rẻ|tốt|thấp|cao)|gia\s+(?:re|tot|thap|cao)|sinh\s+viên|sinh\s+vien|học\s+sinh|hoc\s+sinh|bình\s+dân|binh\s+dan|còn\s+hàng|con\s+hang|sẵn\s+hàng|san\s+hang|có\s+sẵn|co\s+san|chính\s+hãng|chinh\s+hang|phụ\s+kiện|phu\s+kien|sản\s+phẩm|san\s+pham|thiết\s+bị|thiet\s+bi|cửa\s+hàng|cua\s+hang|tư\s+vấn|tu\s+van|gợi\s+ý|goi\s+y|hiện\s+tại|hien\s+tai|bây\s+giờ|bay\s+gio|tầm\s+giá|tam\s+gia|ngân\s+sách|ngan\s+sach|tối\s+đa|toi\s+da|tối\s+thiểu|toi\s+thieu|không\s+quá|khong\s+qua|nhỏ\s+hơn|nho\s+hon|ít\s+hơn|it\s+hon|trở\s+lên|tro\s+len|muốn\s+mua|muon\s+mua|cần\s+tìm|can\s+tim|cho\s+(?:mình|tôi|em|minh|toi)|giúp\s+(?:mình|tôi|em|minh|toi)|shop\s+có\s+bán|shop\s+co\s+ban|có\s+bán|co\s+ban|đang\s+bán|dang\s+ban)/gi;

// Từ dừng theo đúng dấu tiếng Việt (cùng các từ không dấu không bị trùng nghĩa phụ kiện)
const ACCENT_SAFE_STOPWORDS = new Set([
  'tôi',
  'toi',
  'mình',
  'minh',
  'em',
  'anh',
  'chị',
  'bạn',
  'shop',
  'ad',
  'ơi',
  'oi',
  'muốn',
  'muon',
  'cần',
  'can',
  'tìm',
  'tim',
  'mua',
  'kiếm',
  'kiem',
  'xem',
  'hỏi',
  'hoi',
  'cho',
  'giúp',
  'giup',
  'với',
  'voi',
  'nhé',
  'nhe',
  'nha',
  'ạ',
  'đi',
  'thử',
  'không',
  'khong',
  'ko',
  'k',
  'có',
  'đang',
  'dang',
  'đag',
  'dag',
  'bán',
  'nào',
  'nao',
  'gì',
  'gi',
  'loại',
  'loai',
  'mẫu',
  'mau',
  'con',
  'chiếc',
  'chiec',
  'cái',
  'cai',
  'máy',
  'may',
  'đồ',
  'đó',
  'hàng',
  'tốt',
  'ngon',
  'đẹp',
  'rẻ',
  'mới',
  'nhất',
  'của',
  'cua',
  'dành',
  'về',
  'một',
  'vài',
  'những',
  'nhung',
  'các',
  'cac',
  'này',
  'kia',
  'thì',
  'là',
  'và',
  'hay',
  'hoặc',
  'nhưng',
  'mà',
  'bị',
  'được',
  'duoc',
  'bên',
  'tầm',
  'tam',
  'khoảng',
  'khoang',
  'dưới',
  'duoi',
  'trên',
  'tren',
  'từ',
  'đến',
  'tới',
  'quá',
  'hơn',
  'đắt',
  'cao',
  'thấp',
  'nhiều',
  'ít',
  'để',
  'dùng',
  'sử',
  'dụng',
  'rất',
  'khá',
  'cực',
  'siêu',
  'nhỏ',
  'gọn',
  'nhẹ',
  'bền',
  'xịn',
  'gaming',
  'render',
  'chip',
]);

// Kiểm tra một token chuẩn hóa có khớp trong danh sách từ của sản phẩm hay không
function matchesNormalizedToken(words, token) {
  if (!token) return true;
  if (token.length <= 2) {
    return words.includes(token);
  }
  return words.some((word) => word === token || word.startsWith(token) || (token.length >= 4 && word.includes(token)));
}

// Lọc sản phẩm theo từ khóa không dấu nhiều từ (lớp 2 cho phụ kiện mới hoặc model cụ thể), ưu tiên khớp tên/hãng trước
export function filterByKeywordTokens(products, rawQuery) {
  if (!Array.isArray(products) || products.length === 0) return [];
  const normalizedQuery = normalizeVietnameseText(rawQuery);
  if (!normalizedQuery) return products;

  // Tách cụm đồng nghĩa song ngữ trước khi tách từ đơn lẻ
  let remainingQuery = ` ${normalizedQuery} `;
  const requiredGroups = [];
  for (const entry of BILINGUAL_KEYWORD_SYNONYMS) {
    const marker = ` ${entry.phrase} `;
    if (remainingQuery.includes(marker)) {
      requiredGroups.push(entry.alternatives);
      remainingQuery = remainingQuery.replaceAll(marker, ' ');
    }
  }

  const plainTokens = remainingQuery
    .trim()
    .split(/\s+/)
    .filter((tok) => tok && !TOKEN_FILTER_GLUE_WORDS.has(tok) && (tok.length >= 2 || /^\d+$/.test(tok)));

  if (requiredGroups.length === 0 && plainTokens.length === 0) {
    return products;
  }

  const matched = [];
  for (const product of products) {
    const nameBrandNorm = normalizeVietnameseText(`${product?.name || ''} ${product?.brand || ''}`);
    const specValues =
      product?.specs && typeof product.specs === 'object'
        ? Object.values(product.specs)
            .filter((val) => typeof val === 'string' || typeof val === 'number')
            .join(' ')
        : '';
    const fullNorm = normalizeVietnameseText(`${product?.name || ''} ${product?.brand || ''} ${product?.description || ''} ${specValues}`);

    const nameWords = nameBrandNorm ? nameBrandNorm.split(' ') : [];
    const fullWords = fullNorm ? fullNorm.split(' ') : [];

    // Kiểm tra mọi cụm đồng nghĩa đều xuất hiện trong toàn bộ thông tin sản phẩm
    const groupsMatchFull = requiredGroups.every((alts) =>
      alts.some((alt) => ` ${fullNorm} `.includes(` ${alt} `)),
    );
    if (!groupsMatchFull) continue;

    // Kiểm tra mọi token từ khóa đều xuất hiện trong sản phẩm
    const tokensMatchFull = plainTokens.every((tok) => matchesNormalizedToken(fullWords, tok));
    if (!tokensMatchFull) continue;

    const tokensMatchName = plainTokens.every((tok) => matchesNormalizedToken(nameWords, tok));
    const groupsMatchName = requiredGroups.every((alts) =>
      alts.some((alt) => ` ${nameBrandNorm} `.includes(` ${alt} `)),
    );
    const nameHit = tokensMatchName && groupsMatchName ? 1 : 0;

    // Bỏ qua mô tả phủ định như "thiết kế không quạt tản nhiệt" khi tên sản phẩm không chứa từ khóa
    if (
      nameHit === 0 &&
      (` ${fullNorm} `.includes(` khong ${normalizedQuery} `) || ` ${fullNorm} `.includes(` khong co ${normalizedQuery} `))
    ) {
      continue;
    }

    matched.push({
      product,
      nameHit,
    });
  }

  // Đưa sản phẩm khớp trực tiếp ở tên/hãng lên trước sản phẩm chỉ khớp ở mô tả
  matched.sort((a, b) => b.nameHit - a.nameHit);
  return matched.map((entry) => entry.product);
}

// Tập từ đồng nghĩa chung của từng subType để loại bỏ phần q lặp thừa từ LLM làm sót sản phẩm tên tiếng Anh
const REDUNDANT_SUBTYPE_WORDS = {
  headphone: new Set(['tai', 'nghe', 'headphone', 'headphones', 'earphone', 'earphones', 'earbud', 'earbuds', 'headset', 'bluetooth', 'khong', 'day', 'wireless', 'true', 'tws']),
  speaker: new Set(['loa', 'speaker', 'speakers', 'bluetooth', 'khong', 'day', 'wireless', 'di', 'dong', 'thong', 'minh', 'smart']),
  mouse: new Set(['chuot', 'mouse', 'khong', 'day', 'wireless', 'van', 'phong', 'gaming']),
  keyboard: new Set(['ban', 'phim', 'keyboard', 'co', 'khong', 'day', 'wireless', 'gaming']),
  watch: new Set(['dong', 'ho', 'thong', 'minh', 'smartwatch', 'smart', 'watch']),
  powerbank: new Set(['pin', 'sac', 'du', 'phong', 'powerbank', 'power', 'bank', 'battery', 'pack']),
  charger: new Set(['cu', 'bo', 'cap', 'day', 'tram', 'de', 'sac', 'nhanh', 'khong', 'wireless', 'charger', 'adapter']),
  storage: new Set(['o', 'cung', 'ssd', 'hdd', 'di', 'dong', 'roi', 'gan', 'ngoai', 'portable', 'external', 'hard', 'drive']),
  case: new Set(['op', 'lung', 'case', 'bao', 'da']),
  hub: new Set(['hub', 'dock', 'docking', 'chuyen', 'doi', 'cong', 'bo']),
  stylus: new Set(['but', 'cam', 'ung', 'stylus', 'pencil']),
  selfie_camera: new Set(['gay', 'den', 'selfie', 'chup', 'anh', 'tu', 'suong', 'monopod', 'tripod', 'chan', 'may']),
  laptop: new Set(['laptop', 'may', 'tinh', 'xach', 'tay', 'ultrabook', 'gaming', 'van', 'phong', 'hoc', 'tap']),
  tablet: new Set(['may', 'tinh', 'bang', 'tablet']),
  monitor: new Set(['man', 'hinh', 'monitor', 'roi']),
};

const GENERIC_PLACEHOLDER_QUERIES = new Set([
  'may',
  'san pham',
  'thiet bi',
  'dien thoai',
  'smartphone',
  'laptop',
  'phu kien',
  'chup anh',
  'chup anh dep',
  'choi game',
  'pin trau',
  'man hinh dep',
  'cau hinh manh',
  'cau hinh khung',
  'van phong',
  'hoc tap',
  'mong nhe',
  'gia re',
  'sinh vien',
]);

// Làm sạch trường q từ LLM để bỏ từ khóa lặp lại danh mục/nhóm con/hãng/nhu cầu chung
export function cleanAssistantQuery(rawQuery, { subType, brand } = {}) {
  if (typeof rawQuery !== 'string' || !rawQuery.trim()) return undefined;
  const fullNorm = normalizeVietnameseText(rawQuery);
  if (!fullNorm || GENERIC_PLACEHOLDER_QUERIES.has(fullNorm)) return undefined;

  const subWords = subType ? REDUNDANT_SUBTYPE_WORDS[subType] || new Set() : new Set();
  const brandWords = new Set(normalizeVietnameseText(brand || '').split(/\s+/).filter(Boolean));

  const keptTokens = [];
  for (const rawTok of rawQuery.trim().split(/\s+/)) {
    const lowerTok = rawTok.toLowerCase();
    const normTok = normalizeVietnameseText(rawTok);
    if (!normTok) continue;
    if (ACCENT_SAFE_STOPWORDS.has(lowerTok) || TOKEN_FILTER_GLUE_WORDS.has(normTok)) continue;
    if (subWords.has(normTok)) continue;
    if (brandWords.has(normTok)) continue;
    keptTokens.push(rawTok);
  }

  const cleaned = keptTokens.join(' ').trim();
  const cleanedNorm = normalizeVietnameseText(cleaned);
  if (cleanedNorm.length < 2 || GENERIC_PLACEHOLDER_QUERIES.has(cleanedNorm)) {
    return undefined;
  }
  return cleaned;
}

const PRICE_UNIT_SOURCE = 'tr(?:i(?:ệu|eu|uệ|ue|êụ|eụ)|ệu|ịu)?|củ|cu|k|nghìn|nghin|ngàn|ngan|vnđ|vnd|đ';
const PRICE_UNIT_BOUNDARY = '(?=$|[\\s,;.)!?/-])';
const RANGE_PRICE_REGEX = new RegExp(
  `(?:(?:từ|tu)\\s*)?(\\d+(?:[.,]\\d+)?)\\s*(${PRICE_UNIT_SOURCE})?\\s*(?:đến|den|tới|toi|-|–)\\s*(\\d+(?:[.,]\\d+)?)\\s*(${PRICE_UNIT_SOURCE})${PRICE_UNIT_BOUNDARY}`,
  'i',
);
const BELOW_PRICE_REGEX = new RegExp(
  `(?:dưới|duoi|nhỏ\\s+hơn|nho\\s+hon|ít\\s+hơn|it\\s+hon|<)\\s*(\\d+(?:[.,]\\d+)?)\\s*(${PRICE_UNIT_SOURCE})(\\d)?${PRICE_UNIT_BOUNDARY}`,
  'i',
);
const MAX_PRICE_REGEX = new RegExp(
  `(?:tối\\s+đa|toi\\s+da|không\\s+quá|khong\\s+qua|không\\s+vượt\\s+quá|khong\\s+vuot\\s+qua|<=|tầm|tam|khoảng|khoang|trong\\s+tầm|trong\\s+tam|ngân\\s+sách|ngan\\s+sach)\\s*(\\d+(?:[.,]\\d+)?)\\s*(${PRICE_UNIT_SOURCE})(\\d)?${PRICE_UNIT_BOUNDARY}`,
  'i',
);
const MIN_PRICE_REGEX = new RegExp(
  `(?:trên|tren|từ|tu|tối\\s+thiểu|toi\\s+thieu|>=)\\s*(\\d+(?:[.,]\\d+)?)\\s*(${PRICE_UNIT_SOURCE})(\\d)?${PRICE_UNIT_BOUNDARY}(?:\\s*(?:trở\\s+lên|tro\\s+len))?`,
  'i',
);
const BARE_PRICE_REGEX = new RegExp(
  `(?:^|[\\s,;(.])(\\d+(?:[.,]\\d+)?)\\s*(${PRICE_UNIT_SOURCE})(\\d)?${PRICE_UNIT_BOUNDARY}`,
  'i',
);

// Trích xuất cụm từ khóa sản phẩm mới (lớp 2) khi câu hỏi không khớp danh mục/nhóm con cố định nào
function extractFallbackKeyword(rawText, { brand, excludedBrands } = {}) {
  let working = String(rawText || '').trim();
  if (!working) return null;

  // Bỏ các đoạn giá, RAM, nhu cầu chung và hãng đã được trích xuất thành bộ lọc có cấu trúc
  working = working
    .replace(RANGE_PRICE_REGEX, ' ')
    .replace(BELOW_PRICE_REGEX, ' ')
    .replace(MAX_PRICE_REGEX, ' ')
    .replace(MIN_PRICE_REGEX, ' ')
    .replace(BARE_PRICE_REGEX, ' ')
    .replace(/(?:ram\s*(?:ít nhất|từ|>=|tối thiểu)?\s*\d+\s*gb|\d+\s*gb\s*ram)/gi, ' ')
    .replace(FALLBACK_STRIP_PHRASES_REGEX, ' ');

  const brandsToStrip = [brand, ...(Array.isArray(excludedBrands) ? excludedBrands : [])].filter(Boolean);
  for (const b of brandsToStrip) {
    const escaped = String(b).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    working = working.replace(new RegExp(`\\b${escaped}\\b`, 'gi'), ' ');
  }

  // Giữ nguyên dấu tiếng Việt khi lọc từ dừng để không mất các danh từ như "giá đỡ", "đế", "đèn", "thẻ nhớ", "miếng dán"
  const rawTokens = working
    .replace(/[?!.,;:()[\]{}"'“”]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  const kept = [];
  for (let i = 0; i < rawTokens.length; i += 1) {
    const token = rawTokens[i];
    const lowerTok = token.toLowerCase();
    const normTok = normalizeVietnameseText(token);
    if (!normTok) continue;
    if (/^\d+$/.test(normTok)) continue;
    // Giữ từ "giá" khi đi kèm "đỡ" ("giá đỡ"), còn lại bỏ từ "giá" đứng riêng
    const nextLower = String(rawTokens[i + 1] || '').toLowerCase();
    if ((lowerTok === 'giá' || lowerTok === 'gia') && nextLower !== 'đỡ' && nextLower !== 'do') {
      continue;
    }
    if (ACCENT_SAFE_STOPWORDS.has(lowerTok)) continue;
    kept.push(token);
  }

  if (kept.length === 0 || kept.length > 5) return null;
  const result = kept.join(' ').trim();
  const resultNorm = normalizeVietnameseText(result);
  if (resultNorm.length < 2 || GENERIC_PLACEHOLDER_QUERIES.has(resultNorm)) {
    return null;
  }
  return result;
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
  } else if (
    /(?:so sánh|so sanh|so hai|so 2|so ba|so 3|đối chiếu|doi chieu|\bvs\.?\b|\bversus\b|khác gì|khac gi|khác nhau|khac nhau)/.test(
      lower,
    ) ||
    /(?:nên mua|nen mua|nên chọn|nen chon|chọn|chon|lấy|lay)\s+[^?.,;!]{2,45}\s+(?:hay|hoặc|hoac)\s+[^?.,;!]{2,45}/.test(
      lower,
    )
  ) {
    quickIntent = 'compare';
  }

  // Nhận diện yêu cầu xóa giới hạn giá (có dấu và không dấu)
  if (/(?:bỏ giới hạn giá|bo gioi han gia|không giới hạn giá|khong gioi han gia|bỏ lọc giá|bo loc gia|mọi mức giá|moi muc gia)/.test(lower)) {
    clear.push('minPrice', 'maxPrice', 'maxPriceExclusive');
  } else {
    // Bắt khoảng giá từ X đến Y (có dấu, không dấu và biến thể gõ sai dấu)
    const rangeMatch = lower.match(RANGE_PRICE_REGEX);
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
      // Bắt ngưỡng giá dưới (loại trừ biên trên, hỗ trợ không dấu và biến thể triuệ)
      const belowMatch = lower.match(BELOW_PRICE_REGEX);
      if (belowMatch) {
        const maxVal = parseVietnamesePrice(belowMatch[1], belowMatch[2], belowMatch[3]);
        if (maxVal !== null) {
          set.maxPrice = maxVal;
          set.maxPriceExclusive = true;
        }
      } else {
        // Bắt ngưỡng giá tối đa / tầm / khoảng (bao gồm biên trên)
        const maxMatch = lower.match(MAX_PRICE_REGEX);
        if (maxMatch) {
          const maxVal = parseVietnamesePrice(maxMatch[1], maxMatch[2], maxMatch[3]);
          if (maxVal !== null) {
            set.maxPrice = maxVal;
            set.maxPriceExclusive = false;
          }
        }
      }

      // Bắt ngưỡng giá tối thiểu (hỗ trợ không dấu)
      const minMatch = lower.match(MIN_PRICE_REGEX);
      if (minMatch && set.maxPrice === undefined) {
        const minVal = parseVietnamesePrice(minMatch[1], minMatch[2], minMatch[3]);
        if (minVal !== null) {
          set.minPrice = minVal;
        }
      }

      // Bắt mức giá viết trần không kèm giới từ (ví dụ "tai nghe 2 triệu", "chuột 1tr5"), bỏ qua số nhỏ như 4K
      if (set.minPrice === undefined && set.maxPrice === undefined) {
        const bareMatch = lower.match(BARE_PRICE_REGEX);
        if (bareMatch) {
          const bareVal = parseVietnamesePrice(bareMatch[1], bareMatch[2], bareMatch[3]);
          if (bareVal !== null && bareVal >= 50_000) {
            set.maxPrice = bareVal;
            set.maxPriceExclusive = false;
          }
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

  // Ưu tiên nhận diện phụ kiện cụ thể trước để "ốp lưng iPhone", "hub cho MacBook", "ổ cứng di động" không nhầm sang Điện thoại/Laptop
  const accessorySubType = detectAccessorySubType(lower);
  const hasExtraAccessoryTerm = GENERAL_EXTRA_ACCESSORY_REGEX.test(lower);
  const mentionsGenericAccessory = /(?:phụ\s+kiện|phu\s+kien)/i.test(lower);
  const laptopSubType = accessorySubType || hasExtraAccessoryTerm ? null : detectLaptopSubType(lower);

  if (accessorySubType) {
    set.category = 'Phụ kiện';
    set.subType = accessorySubType;
  } else if (hasExtraAccessoryTerm || mentionsGenericAccessory) {
    set.category = 'Phụ kiện';
  } else if (PHONE_QUERY_REGEX.test(lower)) {
    set.category = 'Điện thoại';
  } else if (laptopSubType) {
    set.category = 'Laptop';
    set.subType = laptopSubType;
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
    // Chỉ xóa subType cũ khi khách muốn liệt kê chung cả danh mục mà không nêu nhóm con mới
    if (!set.subType) {
      clear.push('subType');
    }
  }

  // Nhận diện câu hỏi nhờ tư vấn chốt lựa chọn trên các mẫu vừa xem/so sánh
  const CHOICE_ADVICE_REGEX =
    /(?:(?:nên|nen)\s+(?:chọn|chon|mua|lấy|lay|chốt|chot)|(?:khuyên|khuyen)\s+(?:mình|minh|tôi|toi|em)?\s*(?:chọn|chon|mua|lấy|lay)|(?:không\s+biết|khong\s+biet|chưa\s+biết|chua\s+biet)\s+(?:chọn|chon|mua|lấy|lay)|(?:phân\s+vân|phan\s+van)|(?:giúp|giup)\s+(?:mình|minh|tôi|toi|em)\s+(?:chọn|chon|chốt|chot)|(?:chốt\s+giúp|chot\s+giup)|(?:theo\s+(?:bạn|ban|shop|ad)[\s,]+(?:tôi|toi|mình|minh|em)?\s*(?:nên\s+|nen\s+)?(?:chọn|chon|mua|lấy|lay))|(?:^|[\s,;.!?])(?:chọn|chon|chốt|chot)\s+(?:cái|cai|con|mẫu|mau|máy|may|chiếc|chiec|em)\s+(?:nào|nao)|(?:^|[\s,;.!?])(?:cái|cai|con|mẫu|mau|máy|may|chiếc|chiec|em)\s+(?:nào|nao)\s+(?:tốt|tot|ngon|ổn|on|đáng\s+mua|dang\s+mua|phù\s+hợp|phu\s+hop|hợp|hop|hợp\s+lý|hop\s+ly|chuẩn|chuan|ok|oke)(?:\s+(?:hơn|hon|nhất|nhat))?)/i;

  const compareTargets = quickIntent === 'compare' ? extractCompareTargets(raw, positions) : [];
  const hasExplicitNewTarget = Boolean(set.category || set.subType || set.brand);
  const isChoiceAdvice =
    quickIntent === null &&
    !hasExplicitNewTarget &&
    compareTargets.length === 0 &&
    CHOICE_ADVICE_REGEX.test(lower);

  // Nhận diện câu hỏi tìm kiếm mới độc lập (không phải câu lọc tiếp trên kết quả cũ)
  const isRefinementQuery =
    clear.length > 0 ||
    excludedBrands.length > 0 ||
    /(?:trừ|tru|ngoại trừ|ngoai tru|chỉ lấy|chi lay|chỉ\s+\w+\s+thôi|chi\s+\w+\s+thoi|rẻ hơn|re hon|đắt hơn|dat hon|mạnh hơn|manh hon|tốt hơn|tot hon|còn con nào|con con nao|còn máy nào|con may nao|mẫu khác|mau khac|con khác|con khac|thêm tiêu chí|them tieu chi|đổi sang hãng|doi sang hang|bỏ giới hạn|bo gioi han)/.test(
      lower,
    );

  // Lớp 2: trích xuất từ khóa tự do cho phụ kiện loại mới (ngoài 12 nhóm) khi không phải lệnh lọc tiếp hay liệt kê chung
  const shouldExtractFallbackKeyword =
    quickIntent === null &&
    !isChoiceAdvice &&
    !isRefinementQuery &&
    !isBroadListingQuery &&
    !set.subType &&
    set.category !== 'Điện thoại';
  if (shouldExtractFallbackKeyword) {
    const fallbackQ = extractFallbackKeyword(raw, {
      brand: set.brand,
      excludedBrands: set.excludedBrands,
    });
    if (fallbackQ) {
      set.q = fallbackQ;
    }
  }

  // Nhận diện người dùng đã nêu mục đích sử dụng cụ thể (kể cả ngoài 5 nhóm NEED_MAP như chụp ảnh, văn phòng)
  const hasUseCaseMention =
    needs.length > 0 ||
    /(?:chụp ảnh|chup anh|chụp hình|chup hinh|camera|quay phim|quay video|văn phòng|van phong|học tập|hoc tap|làm việc|lam viec|mỏng nhẹ|mong nhe|nhỏ gọn|nho gon|thiết kế đẹp|thiet ke dep|bền|ben|sang trọng|sang trong)/.test(
      lower,
    );

  // Nhận diện người dùng đã cung cấp tiêu chí/nhu cầu rõ ràng để chốt mẫu (giá, RAM, nhu cầu, kích thước, hệ sinh thái...)
  const hasExtraChoiceCriteria =
    /(?:dễ cầm|de cam|lâu dài|lau dai|hệ sinh thái|he sinh thai|cao cấp|cao cap|xem phim|lướt web|luot web|mạng xã hội|mang xa hoi|tiktok|youtube|đa nhiệm|da nhiem|sạc nhanh|sac nhanh|bộ nhớ|bo nho|dung lượng|dung luong|ngân sách|ngan sach|hạn chế|han che|rẻ hơn|re hon|đắt hơn|dat hon|giá cả|gia ca|giá tốt|gia tot|giá hợp lý|gia hop ly|giá ổn|gia on|cân bằng|can bang|hiệu năng|hieu nang|mạnh nhất|manh nhat|không ngại giá|khong ngai gia)/i.test(
      lower,
    );
  const hasChoiceCriteria =
    hasUseCaseMention ||
    hasExtraChoiceCriteria ||
    set.minPrice !== undefined ||
    set.maxPrice !== undefined ||
    set.minRamGb !== undefined ||
    set.sortBy !== undefined;

  // Nhận diện câu hỏi có nhắc tên dòng sản phẩm hoặc phụ kiện cụ thể (không cần hỏi lại loại thiết bị)
  const hasExplicitProductHint =
    set.category !== undefined ||
    set.subType !== undefined ||
    set.brand !== undefined ||
    set.q !== undefined ||
    /(?:galaxy|redmi|poco|pixel|thinkpad|ideapad|vivobook|zenbook|legion|inspiron|xps|pavilion|surface|buds|watch|pencil|hub|dock|ssd|ram|chip|màn hình|man hinh)/.test(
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
    hasChoiceCriteria,
    isChoiceAdvice,
    hasExplicitProductHint,
    laptopSubType,
    accessorySubType,
    positions,
    quantity,
    compareTargets,
  };
}

// Gộp bộ lọc cũ với thay đổi mới (set/clear), tự reset khi chuyển chủ đề, đổi danh mục hoặc đổi nhóm phụ kiện
export function mergeFilters(prev = {}, set = {}, clear = [], { resetPrevious = false } = {}) {
  const prevObj = prev && typeof prev === 'object' ? prev : {};
  const isCategorySwitched = Boolean(set?.category && prevObj.category && set.category !== prevObj.category);
  const isSubTypeSwitched = Boolean(set?.subType && prevObj.subType && set.subType !== prevObj.subType);
  const isSwitchedFromKeywordToSubType = Boolean(set?.subType && prevObj.q && !prevObj.subType);
  const isSwitchedToNewKeyword = Boolean(
    set?.q &&
      ((prevObj.subType && !set?.subType) ||
        (prevObj.q && normalizeVietnameseText(set.q) !== normalizeVietnameseText(prevObj.q))),
  );
  const shouldReset =
    resetPrevious || isCategorySwitched || isSubTypeSwitched || isSwitchedFromKeywordToSubType || isSwitchedToNewKeyword;
  const next = shouldReset ? {} : { ...prevObj };

  // Luôn dọn cờ chờ hỏi nhu cầu chốt mẫu khi chuyển sang luồng tìm kiếm/lọc thông thường
  delete next.awaitingChoiceNeed;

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

// Từ dừng cần loại ở đầu/cuối mỗi vế tên sản phẩm khi tách câu so sánh trực tiếp
const COMPARE_SIDE_LEADING_REGEX =
  /^(?:hãy|hay|giúp|giup|mình|minh|tôi|toi|cho|xem|giữa|giua|giữa\s+con|con|mẫu|mau|chiếc|chiec|máy|may|sản phẩm|san pham|điện thoại|dien thoai|laptop|tai nghe|cái|cai|em|anh|chị|chi|shop|ơi|oi|bạn|ban)\s+/i;
const COMPARE_SIDE_TRAILING_REGEX =
  /\s+(?:đi|di|nhé|nhe|nha|nhỉ|nhi|ạ|a|với|voi|giúp|giup|mình|minh|tôi|toi|xem|nào|nao|hơn|hon|tốt hơn|tot hon|ổn hơn|on hon|đáng mua hơn|dang mua hon|ngon hơn|ngon hon|khác gì|khac gi|khác nhau|khac nhau|không|khong|ko|k|nhé bạn|nhe ban)$/i;
const COMPARE_POSITION_ONLY_SIDE_REGEX =
  /^(?:(?:con|mẫu|mau|máy|may|chiếc|chiec|sản phẩm|san pham)\s*)?(?:đầu|dau|đầu tiên|dau tien|thứ\s*(?:nhất|nhat|hai|ba|1|2|3)|thu\s*(?:nhat|hai|ba|1|2|3)|cuối|cuoi|số\s*[123]|so\s*[123]|[123]|hai\s*(?:con|mẫu|máy)|2\s*(?:con|mẫu|máy)|ba\s*(?:con|mẫu|máy)|3\s*(?:con|mẫu|máy)|nhau|chúng|chung)$/i;

// Làm sạch tiền tố/hậu tố lịch sự của một vế tên sản phẩm trong câu so sánh
function cleanCompareSide(rawSide) {
  let text = String(rawSide || '')
    .replace(/[?!.,;:()[\]{}"'“”]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Lặp cắt các từ đệm ở đầu và cuối để giữ lại phần tên sản phẩm cốt lõi
  for (let i = 0; i < 4; i += 1) {
    const next = text
      .replace(COMPARE_SIDE_LEADING_REGEX, '')
      .replace(COMPARE_SIDE_TRAILING_REGEX, '')
      .trim();
    if (next === text) break;
    text = next;
  }

  return text;
}

// Tách danh sách 2–3 tên sản phẩm mục tiêu từ câu so sánh trực tiếp (ví dụ "so sánh iPhone 15 Pro vs POCO")
export function extractCompareTargets(text, existingPositions = []) {
  const raw = typeof text === 'string' ? text.trim() : '';
  if (!raw) return [];

  let body = raw
    .replace(/[?!.,;:()[\]{}"'“”]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Gỡ cụm mở đầu kích hoạt so sánh và cụm hỏi kết thúc
  body = body
    .replace(
      /^(?:(?:bạn|ban|shop|trợ lý|tro ly|ad|em|mình|minh|tôi|toi)\s+)?(?:hãy|hay|giúp|giup|cho|muốn|muon|cần|can)?\s*(?:mình|minh|tôi|toi|em)?\s*(?:so sánh|so sanh|đối chiếu|doi chieu|nên mua|nen mua|nên chọn|nen chon|chọn|chon|lấy|lay)\s+(?:giúp|giup|cho)?\s*(?:mình|minh|tôi|toi)?\s*(?:giữa|giua)?\s*/i,
      '',
    )
    .replace(
      /\s+(?:khác gì nhau|khac gi nhau|khác nhau chỗ nào|khac nhau cho nao|khác gì|khac gi|khác nhau|khac nhau|cái nào tốt hơn|cai nao tot hon|con nào ngon hơn|con nao ngon hon|con nào tốt hơn|con nao tot hon|mẫu nào tốt hơn|mau nao tot hon|cái nào hơn|cai nao hon|nên mua con nào|nen mua con nao|nào hơn|nao hon|tốt hơn|tot hon|ổn hơn|on hon|ngon hơn|ngon hon|đi|di|nhé|nhe|nha|nhỉ|nhi|ạ|a|không|khong)\s*$/i,
      '',
    )
    .trim();

  const rawParts = body
    .split(/\s+(?:vs\.?|versus|với|voi|và|va|hay|hoặc|hoac)\s+|\s*\/\s*/i)
    .map(cleanCompareSide)
    .filter(Boolean);

  // Loại bỏ các vế chỉ nêu vị trí ("con đầu", "mẫu 2") để giữ nguyên luồng so sánh theo vị trí cũ
  const validTargets = [];
  for (const part of rawParts) {
    const norm = normalizeVietnameseText(part);
    if (norm.length < 2) continue;
    if (COMPARE_POSITION_ONLY_SIDE_REGEX.test(part.toLowerCase())) continue;
    if (!validTargets.some((existing) => normalizeVietnameseText(existing) === norm)) {
      validTargets.push(part);
    }
  }

  if (validTargets.length < 2) {
    return [];
  }

  // Nếu câu có từ 2 vị trí rõ ràng và không chứa chữ cái nào của tên hãng/mẫu thì nhường luồng vị trí
  if (Array.isArray(existingPositions) && existingPositions.length >= 2 && validTargets.every((t) => /^\d+$/.test(t))) {
    return [];
  }

  return validTargets.slice(0, 3);
}

// Tìm sản phẩm khớp chính xác nhất với tên người dùng gõ (chặn khớp nhầm số đời máy như iPhone 16 vs iPhone 15)
export function findBestProductMatchForQuery(products, rawQuery) {
  const list = Array.isArray(products) ? products : [];
  const queryNorm = normalizeVietnameseText(rawQuery);
  if (!queryNorm || list.length === 0) {
    return { match: null, closest: null };
  }

  const queryTokens = queryNorm
    .split(/\s+/)
    .filter((tok) => tok.length >= 1 && !TOKEN_FILTER_GLUE_WORDS.has(tok));
  if (queryTokens.length === 0) {
    return { match: null, closest: null };
  }

  // Các token chứa chữ số (như 16, 15, f6, s24, m3) dùng để chống ghép nhầm đời máy khác nhau
  const numericTokens = queryTokens.filter((tok) => /\d/.test(tok));
  const alphaTokens = queryTokens.filter((tok) => !/\d/.test(tok) && tok.length >= 2);

  let bestExact = null;
  let bestClosest = null;

  for (const product of list) {
    const nameNorm = normalizeVietnameseText(product?.name || '');
    const brandNorm = normalizeVietnameseText(product?.brand || '');
    const combinedNorm = `${nameNorm} ${brandNorm}`.trim();
    const nameTokenSet = new Set(nameNorm.split(/\s+/).filter(Boolean));
    const combinedTokenSet = new Set(combinedNorm.split(/\s+/).filter(Boolean));

    let matchedAllCount = 0;
    let matchedNameCount = 0;
    for (const tok of queryTokens) {
      const inName = nameTokenSet.has(tok) || (tok.length >= 3 && nameNorm.includes(tok));
      const inCombined = inName || combinedTokenSet.has(tok) || (tok.length >= 3 && combinedNorm.includes(tok));
      if (inName) matchedNameCount += 1;
      if (inCombined) matchedAllCount += 1;
    }

    if (matchedAllCount === 0) continue;

    // Kiểm tra khớp đầy đủ toàn bộ token chứa số đời máy trong tên sản phẩm
    const numericMatchedAll = numericTokens.every(
      (numTok) => nameTokenSet.has(numTok) || nameNorm.includes(numTok),
    );
    const coverageRatio = matchedAllCount / queryTokens.length;
    const isStrongMatch =
      numericMatchedAll &&
      matchedNameCount >= 1 &&
      (queryTokens.length <= 2 ? matchedAllCount === queryTokens.length : coverageRatio >= 0.75);

    const exactPhraseBonus = nameNorm.includes(queryNorm) ? 20 : 0;
    const stockBonus = product?.isActive === true && Number(product?.stock) > 0 ? 5 : 0;
    const tightnessScore = matchedNameCount / Math.max(1, nameTokenSet.size);
    const totalScore =
      matchedNameCount * 12 + matchedAllCount * 5 + exactPhraseBonus + stockBonus + tightnessScore * 8;

    if (isStrongMatch) {
      if (!bestExact || totalScore > bestExact.score) {
        bestExact = { product, score: totalScore };
      }
    } else if (alphaTokens.length > 0) {
      // Ghi nhận gợi ý gần nhất cùng dòng sản phẩm (ví dụ hỏi iPhone 16 Pro -> gợi ý iPhone 15 Pro Max)
      const alphaMatches = alphaTokens.filter(
        (tok) => nameTokenSet.has(tok) || (tok.length >= 3 && nameNorm.includes(tok)),
      ).length;
      if (alphaMatches >= 1) {
        const closestScore = alphaMatches * 10 + stockBonus + tightnessScore * 4;
        if (!bestClosest || closestScore > bestClosest.score) {
          bestClosest = { product, score: closestScore };
        }
      }
    }
  }

  return {
    match: bestExact ? bestExact.product : null,
    closest: bestClosest ? bestClosest.product : null,
  };
}

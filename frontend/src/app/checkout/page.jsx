'use client';

import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  CreditCard,
  Banknote,
  MapPin,
  User,
  Phone,
  QrCode,
  AlertCircle,
  ArrowLeft,
  ShoppingBag,
  Star,
  Plus,
} from 'lucide-react';
import OrderSummaryCard from '@/components/cart/OrderSummaryCard';
import { useAuth } from '@/context/AuthContext';
import { useCart } from '@/context/CartContext';
import { useToast } from '@/context/ToastContext';
import { formatVND } from '@/lib/format';
import api from '@/lib/api';

const MAX_SAVED_ADDRESSES = 5;
const SAFE_NAME_REGEX = /^[a-zA-Z0-9\sÀ-ỹ\.\-]+$/;
const SAFE_ADDRESS_REGEX = /^[a-zA-Z0-9\sÀ-ỹ,.\/\-#\(\)]+$/;
const SAFE_LABEL_REGEX = /^[a-zA-Z0-9\sÀ-ỹ.,\-\/\(\)]+$/;
const SQLI_OR_XSS_DETECT = /['";<>\\]|--|\/\*|\*\//;
const VN_PHONE_REGEX = /^(?:0|\+?84)[0-9]{9}$/;

// Khung xương tải trang thanh toán 2 cột khớp bố cục thực tế
function CheckoutSkeleton() {
  return (
    <div className="max-w-7xl w-full min-w-0 mx-auto px-4 sm:px-6 py-8" aria-busy="true" aria-label="Đang tải thông tin thanh toán">
      <div className="flex items-center justify-between gap-4 mb-8">
        <div className="space-y-2">
          <div className="h-8 w-60 rounded-lg bg-neutral-200/80 dark:bg-neutral-800 animate-pulse" />
          <div className="h-4 w-72 max-w-full rounded-md bg-neutral-100 dark:bg-neutral-800/70 animate-pulse" />
        </div>
        <div className="h-4 w-28 rounded-md bg-neutral-100 dark:bg-neutral-800 animate-pulse" />
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-7 space-y-6">
          <div className="h-72 rounded-3xl bg-neutral-100 dark:bg-neutral-800/70 animate-pulse" />
          <div className="h-56 rounded-3xl bg-neutral-100 dark:bg-neutral-800/70 animate-pulse" />
        </div>
        <div className="lg:col-span-5 h-80 rounded-3xl bg-neutral-100 dark:bg-neutral-800/70 animate-pulse" />
      </div>
    </div>
  );
}

const makeRequestKey = () =>
  `order_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;

export default function CheckoutPage() {
  const router = useRouter();
  const { user, isAdmin, loading: authLoading, refreshUser } = useAuth();
  const {
    cart,
    refreshCart,
    appliedPromo,
    applyPromo,
    removePromo,
    storeConfig,
  } = useCart();
  const toast = useToast();

  const savedAddresses = Array.isArray(user?.addresses) ? user.addresses : [];
  const [selectedAddressId, setSelectedAddressId] = useState('custom');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [saveToAddressBook, setSaveToAddressBook] = useState(false);
  const [newAddressLabel, setNewAddressLabel] = useState('Nhà riêng');
  const [paymentMethod, setPaymentMethod] = useState('cod');
  const [honeypot, setHoneypot] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});

  const requestKeyRef = useRef(makeRequestKey());
  const hasInitializedAddressRef = useRef(false);

  // Chỉ tự điền địa chỉ mặc định (hoặc họ tên/SĐT hồ sơ) một lần khi nạp xong phiên
  useEffect(() => {
    if (!user || hasInitializedAddressRef.current) return;
    hasInitializedAddressRef.current = true;
    const list = Array.isArray(user.addresses) ? user.addresses : [];
    if (list.length > 0) {
      const defaultItem = list.find((item) => item.isDefault) || list[0];
      setSelectedAddressId(defaultItem.id);
      setFullName(defaultItem.fullName || '');
      setPhone(defaultItem.phone || '');
      setAddress(defaultItem.address || '');
      return;
    }
    setSelectedAddressId('custom');
    if (user.fullName) setFullName(user.fullName);
    if (user.phone) setPhone(user.phone);
  }, [user]);

  // Điền nhanh thông tin khi chọn một địa chỉ đã lưu trong sổ địa chỉ
  const handleSelectSavedAddress = (item) => {
    setSelectedAddressId(item.id);
    setFullName(item.fullName || '');
    setPhone(item.phone || '');
    setAddress(item.address || '');
    setSaveToAddressBook(false);
    setError('');
  };

  // Chuyển sang chế độ nhập tay địa chỉ giao hàng khác
  const handleSelectCustomAddress = () => {
    setSelectedAddressId('custom');
    setFullName(user?.fullName || '');
    setPhone(user?.phone || '');
    setAddress('');
    setError('');
  };

  const items = cart?.items || [];
  const subtotal = cart?.subtotal || 0;
  const shippingFee = storeConfig?.shippingFee ?? 30000;
  const discount = Math.min(appliedPromo?.discount || 0, subtotal);
  const total = subtotal - discount + shippingFee;
  const anyUnavailable = items.some((i) => !i.available);

  const cartSignature = `${items.map((i) => `${i.productId}:${i.quantity}`).join(',')}|${appliedPromo?.code || ''}|${paymentMethod}`;
  useEffect(() => {
    requestKeyRef.current = makeRequestKey();
  }, [cartSignature]);

  const handleCreateOrder = async () => {
    setError('');
    setFieldErrors({});

    const trimmedName = fullName.trim();
    const trimmedPhone = phone.trim();
    const trimmedAddress = address.trim();

    if (!trimmedName || trimmedName.length < 2) {
      setError('Vui lòng nhập họ tên người nhận hàng (tối thiểu 2 ký tự)');
      return;
    }
    if (SQLI_OR_XSS_DETECT.test(trimmedName) || !SAFE_NAME_REGEX.test(trimmedName)) {
      setError('Họ và tên chứa ký tự đặc biệt không hợp lệ');
      return;
    }
    if (!trimmedPhone || !VN_PHONE_REGEX.test(trimmedPhone)) {
      setError('Vui lòng nhập số điện thoại hợp lệ (10 chữ số, ví dụ: 0912345678)');
      return;
    }
    if (!trimmedAddress || trimmedAddress.length < 5) {
      setError('Vui lòng nhập địa chỉ giao hàng chi tiết (tối thiểu 5 ký tự)');
      return;
    }
    if (SQLI_OR_XSS_DETECT.test(trimmedAddress) || !SAFE_ADDRESS_REGEX.test(trimmedAddress)) {
      setError('Địa chỉ chứa ký tự đặc biệt không hợp lệ');
      return;
    }
    if (items.length === 0) {
      setError('Giỏ hàng của bạn đang trống');
      return;
    }
    if (anyUnavailable) {
      setError('Giỏ hàng có sản phẩm không khả dụng hoặc vượt quá tồn kho');
      return;
    }

    try {
      setSubmitting(true);
      const order = await api.post('/api/orders', {
        requestKey: requestKeyRef.current,
        paymentMethod,
        shippingAddress: {
          fullName: trimmedName,
          phone: trimmedPhone,
          address: trimmedAddress,
        },
        promotionCode: appliedPromo?.code || undefined,
        website_url: honeypot,
      });

      // Lưu địa chỉ mới vào sổ địa chỉ nếu người dùng tích chọn (không chặn luồng đặt hàng)
      if (
        selectedAddressId === 'custom' &&
        saveToAddressBook &&
        savedAddresses.length < MAX_SAVED_ADDRESSES
      ) {
        const cleanLabel = newAddressLabel.trim();
        const validLabel =
          cleanLabel &&
          cleanLabel.length <= 30 &&
          !SQLI_OR_XSS_DETECT.test(cleanLabel) &&
          SAFE_LABEL_REGEX.test(cleanLabel)
            ? cleanLabel
            : '';
        try {
          await api.post('/api/auth/addresses', {
            label: validLabel,
            fullName: trimmedName,
            phone: trimmedPhone,
            address: trimmedAddress,
            isDefault: savedAddresses.length === 0,
          });
          await refreshUser();
        } catch {
          // Bỏ qua lỗi lưu sổ địa chỉ để không ảnh hưởng đơn hàng đã tạo thành công
        }
      }

      removePromo();
      requestKeyRef.current = makeRequestKey();
      await refreshCart();
      toast.success('Đặt hàng thành công!');
      router.push(`/orders/${order._id}`);
    } catch (err) {
      setError(err.message || 'Không thể tạo đơn hàng. Vui lòng thử lại.');
      if (err.fieldErrors) setFieldErrors(err.fieldErrors);
      toast.error(err.message || 'Lỗi đặt hàng');
    } finally {
      setSubmitting(false);
    }
  };

  if (authLoading) {
    return <CheckoutSkeleton />;
  }

  if (!user) {
    return (
      <div className="max-w-7xl mx-auto px-6 py-20 text-center">
        <div className="w-16 h-16 rounded-full bg-blue-50 dark:bg-blue-950/60 text-brand-blue flex items-center justify-center mx-auto mb-4">
          <ShoppingBag className="w-8 h-8" />
        </div>
        <h2 className="text-2xl font-bold text-neutral-900 dark:text-white mb-2">
          Đăng nhập để hoàn tất đặt hàng
        </h2>
        <p className="text-xs text-neutral-600 dark:text-neutral-400 max-w-sm mx-auto mb-6 text-pretty">
          Giỏ hàng của bạn được giữ nguyên và tự động đồng bộ ngay sau khi đăng nhập.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <Link
            href="/login?redirect=/checkout"
            className="inline-block px-8 py-3.5 rounded-full bg-brand-blue hover:bg-brand-blue-hover text-white text-xs font-bold transition-colors"
          >
            Đăng nhập ngay
          </Link>
          <Link
            href="/cart"
            className="inline-block px-6 py-3.5 rounded-full border border-neutral-300 dark:border-neutral-700 text-neutral-800 dark:text-neutral-200 hover:bg-neutral-100 text-xs font-bold transition-colors"
          >
            Quay lại giỏ hàng
          </Link>
        </div>
      </div>
    );
  }

  if (isAdmin) {
    return (
      <div className="max-w-7xl mx-auto px-6 py-20 text-center space-y-4">
        <h2 className="text-xl font-bold">Tài khoản Quản trị viên không thể đặt hàng</h2>
        <Link href="/admin" className="inline-block px-6 py-3 rounded-xl bg-neutral-900 text-white text-xs font-bold">
          Về Trang Quản Trị
        </Link>
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="max-w-7xl mx-auto px-6 py-20 text-center">
        <div className="w-16 h-16 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-500 flex items-center justify-center mx-auto mb-4">
          <ShoppingBag className="w-8 h-8" />
        </div>
        <h2 className="text-xl font-bold text-neutral-900 dark:text-white mb-2">
          Giỏ hàng của bạn đang trống
        </h2>
        <p className="text-xs text-neutral-600 dark:text-neutral-400 max-w-sm mx-auto mb-6 text-pretty">
          Chọn thêm thiết bị yêu thích vào giỏ hàng trước khi tiến hành thanh toán.
        </p>
        <Link
          href="/products"
          className="inline-block px-8 py-3.5 rounded-full bg-brand-blue hover:bg-brand-blue-hover text-white text-xs font-bold transition-colors"
        >
          Khám phá sản phẩm
        </Link>
      </div>
    );
  }

  const bank = storeConfig?.bank || {
    name: 'Vietcombank',
    account: '0123456789',
    holder: 'CUA HANG CONG NGHE',
  };

  return (
    <div className="max-w-7xl w-full min-w-0 mx-auto px-4 sm:px-6 py-8">
      {/* Top Bar */}
      <div className="flex items-center justify-between mb-8">
        <div>
          <h1 className="text-2xl sm:text-3xl font-black text-neutral-900 dark:text-white">
            Thanh Toán & Đặt Hàng
          </h1>
          <p className="text-xs text-neutral-500 mt-1">
            Xác nhận thông tin giao hàng và phương thức thanh toán
          </p>
        </div>

        <Link
          href="/cart"
          className="text-xs font-bold text-brand-blue hover:underline flex items-center gap-1.5"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Quay lại giỏ hàng
        </Link>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Fake Hidden Form Field (Honeypot) to trap automated order/card-testing bots */}
        <div aria-hidden="true" className="absolute -left-[9999px] w-px h-px overflow-hidden opacity-0 pointer-events-none">
          <label htmlFor="checkout-website-url">Website</label>
          <input
            id="checkout-website-url"
            name="website_url"
            type="text"
            tabIndex={-1}
            autoComplete="off"
            value={honeypot}
            onChange={(e) => setHoneypot(e.target.value)}
          />
        </div>

        {/* Left Column: Delivery Form & Payment Choice (Cols 1-7) */}
        <div className="lg:col-span-7 space-y-8">
          {(error || anyUnavailable) && (
            <div className="p-4 rounded-2xl bg-red-50 border border-red-200 text-red-700 text-xs flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">
                  {error || 'Có sản phẩm trong giỏ hàng đã hết hoặc vượt quá tồn kho. Vui lòng quay lại giỏ hàng để điều chỉnh.'}
                </p>
                {Object.keys(fieldErrors).length > 0 && (
                  <ul className="mt-1 list-disc list-inside space-y-0.5">
                    {Object.entries(fieldErrors).map(([k, msgs]) => (
                      <li key={k}>
                        {k}: {Array.isArray(msgs) ? msgs.join(', ') : String(msgs)}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}

          {/* 1. Recipient Information */}
          <div className="p-5 sm:p-7 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <MapPin className="w-5 h-5 text-brand-blue" />
                <h2 className="text-base font-bold text-neutral-900 dark:text-white">
                  1. Thông tin người nhận hàng
                </h2>
              </div>
              <Link
                href="/profile?tab=addresses"
                className="text-xs font-semibold text-brand-blue hover:underline whitespace-nowrap"
              >
                Quản lý sổ địa chỉ
              </Link>
            </div>

            {/* Bộ chọn nhanh từ sổ địa chỉ đã lưu */}
            {savedAddresses.length > 0 && (
              <div className="space-y-2.5">
                <p className="text-xs font-semibold text-neutral-600 dark:text-neutral-400">
                  Chọn nhanh địa chỉ đã lưu
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {savedAddresses.map((item) => {
                    const isSelected = selectedAddressId === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleSelectSavedAddress(item)}
                        className={`text-left p-3.5 rounded-2xl border-2 transition-colors cursor-pointer ${
                          isSelected
                            ? 'border-brand-blue bg-blue-50/60 dark:bg-blue-950/30'
                            : 'border-neutral-200 dark:border-neutral-800 hover:border-neutral-300 dark:hover:border-neutral-700'
                        }`}
                      >
                        <div className="flex flex-wrap items-center gap-1.5 mb-1">
                          <span className="text-xs font-bold text-neutral-900 dark:text-white truncate">
                            {item.fullName}
                          </span>
                          {item.label && (
                            <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300">
                              {item.label}
                            </span>
                          )}
                          {item.isDefault && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-blue-100 dark:bg-blue-950 text-brand-blue">
                              <Star className="w-2.5 h-2.5 fill-current" aria-hidden="true" />
                              Mặc định
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-neutral-500 tabular-nums">{item.phone}</p>
                        <p className="text-[11px] text-neutral-600 dark:text-neutral-400 line-clamp-2 mt-0.5">
                          {item.address}
                        </p>
                      </button>
                    );
                  })}

                  <button
                    type="button"
                    onClick={handleSelectCustomAddress}
                    className={`text-left p-3.5 rounded-2xl border-2 border-dashed transition-colors flex items-center gap-2 cursor-pointer ${
                      selectedAddressId === 'custom'
                        ? 'border-brand-blue bg-blue-50/40 dark:bg-blue-950/20 text-brand-blue'
                        : 'border-neutral-300 dark:border-neutral-700 text-neutral-600 dark:text-neutral-400 hover:border-neutral-400'
                    }`}
                  >
                    <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span className="text-xs font-bold">Nhập địa chỉ giao hàng khác</span>
                  </button>
                </div>
              </div>
            )}

            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="checkout-fullName" className="block w-fit cursor-pointer text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1.5">
                    Họ và tên người nhận <span className="text-red-500">*</span>
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      id="checkout-fullName"
                      name="fullName"
                      type="text"
                      required
                      placeholder="Nguyễn Văn A"
                      value={fullName}
                      onChange={(e) => {
                        setFullName(e.target.value);
                        if (selectedAddressId !== 'custom') setSelectedAddressId('custom');
                      }}
                      className="w-full pl-10 pr-3.5 py-3 bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-xl text-xs sm:text-sm text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-brand-blue"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="checkout-phone" className="block w-fit cursor-pointer text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1.5">
                    Số điện thoại liên hệ <span className="text-red-500">*</span>
                  </label>
                  <div className="relative">
                    <Phone className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      id="checkout-phone"
                      name="phone"
                      type="tel"
                      required
                      placeholder="0912 345 678"
                      value={phone}
                      onChange={(e) => {
                        setPhone(e.target.value);
                        if (selectedAddressId !== 'custom') setSelectedAddressId('custom');
                      }}
                      className="w-full pl-10 pr-3.5 py-3 bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-xl text-xs sm:text-sm text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-brand-blue"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label htmlFor="checkout-address" className="block w-fit cursor-pointer text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1.5">
                  Địa chỉ giao hàng chi tiết <span className="text-red-500">*</span>
                </label>
                <textarea
                  id="checkout-address"
                  name="address"
                  rows={2}
                  required
                  placeholder="Số nhà, tên đường, Phường/Xã, Quận/Huyện, Tỉnh/Thành phố..."
                  value={address}
                  onChange={(e) => {
                    setAddress(e.target.value);
                    if (selectedAddressId !== 'custom') setSelectedAddressId('custom');
                  }}
                  className="w-full p-3.5 bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-xl text-xs sm:text-sm text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-brand-blue"
                />
              </div>

              {/* Tùy chọn lưu địa chỉ nhập tay mới vào sổ địa chỉ */}
              {selectedAddressId === 'custom' && savedAddresses.length < MAX_SAVED_ADDRESSES && (
                <div className="pt-1 space-y-2.5">
                  <label className="inline-flex items-center gap-2.5 text-xs font-medium text-neutral-700 dark:text-neutral-300 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={saveToAddressBook}
                      onChange={(e) => setSaveToAddressBook(e.target.checked)}
                      className="rounded border-neutral-300 text-brand-blue focus:ring-brand-blue"
                    />
                    <span>Lưu địa chỉ này vào sổ địa chỉ cho lần mua sau</span>
                  </label>
                  {saveToAddressBook && (
                    <div className="max-w-xs pl-6">
                      <label htmlFor="checkout-address-label" className="block text-[11px] font-medium text-neutral-500 mb-1">
                        Nhãn gợi nhớ (tùy chọn)
                      </label>
                      <input
                        id="checkout-address-label"
                        type="text"
                        maxLength={30}
                        value={newAddressLabel}
                        onChange={(e) => setNewAddressLabel(e.target.value)}
                        placeholder="Ví dụ: Nhà riêng, Văn phòng"
                        className="w-full px-3 py-2 bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-xl text-xs text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-brand-blue"
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* 2. Payment Method Selector */}
          <div className="p-6 sm:p-7 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-5">
            <div className="flex items-center gap-2">
              <CreditCard className="w-5 h-5 text-brand-blue" />
              <h2 className="text-base font-bold text-neutral-900 dark:text-white">
                2. Chọn phương thức thanh toán
              </h2>
            </div>

            <div className="space-y-3">
              <label
                className={`flex items-start gap-3.5 p-4 rounded-2xl border-2 transition-colors cursor-pointer ${
                  paymentMethod === 'cod'
                    ? 'border-brand-blue bg-blue-50/50 dark:bg-blue-950/20'
                    : 'border-neutral-200 dark:border-neutral-800 hover:border-neutral-300'
                }`}
              >
                <input
                  type="radio"
                  name="paymentMethod"
                  value="cod"
                  checked={paymentMethod === 'cod'}
                  onChange={() => setPaymentMethod('cod')}
                  className="mt-1 text-brand-blue focus:ring-brand-blue"
                />
                <div className="flex-1">
                  <div className="flex items-center gap-2">
                    <Banknote className="w-4 h-4 text-emerald-600" />
                    <span className="text-sm font-bold text-neutral-900 dark:text-white">
                      Thanh toán khi nhận hàng (COD)
                    </span>
                  </div>
                  <p className="text-xs text-neutral-500 mt-1">
                    Thanh toán trực tiếp bằng tiền mặt cho nhân viên giao hàng khi nhận máy.
                  </p>
                </div>
              </label>

              <label
                className={`flex items-start gap-3.5 p-4 rounded-2xl border-2 transition-colors cursor-pointer ${
                  paymentMethod === 'bank'
                    ? 'border-brand-blue bg-blue-50/50 dark:bg-blue-950/20'
                    : 'border-neutral-200 dark:border-neutral-800 hover:border-neutral-300'
                }`}
              >
                <input
                  type="radio"
                  name="paymentMethod"
                  value="bank"
                  checked={paymentMethod === 'bank'}
                  onChange={() => setPaymentMethod('bank')}
                  className="mt-1 text-brand-blue focus:ring-brand-blue"
                />
                <div className="flex-1">
                  <div className="flex items-center gap-2">
                    <QrCode className="w-4 h-4 text-brand-blue" />
                    <span className="text-sm font-bold text-neutral-900 dark:text-white">
                      Chuyển khoản ngân hàng (VietQR)
                    </span>
                  </div>
                  <p className="text-xs text-neutral-500 mt-1">
                    Chuyển khoản qua tài khoản ngân hàng cửa hàng; mã nội dung chuyển khoản được cấp ngay sau khi đặt đơn.
                  </p>
                </div>
              </label>
            </div>

            {paymentMethod === 'bank' && (
              <div className="p-5 rounded-2xl bg-neutral-900 text-white space-y-4">
                <div className="flex items-center justify-between pb-3 border-b border-neutral-800">
                  <span className="text-xs font-bold text-amber-400 uppercase tracking-wider">
                    Thông tin chuyển khoản ngân hàng
                  </span>
                  <span className="text-[11px] text-neutral-300 font-semibold">{bank.name}</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <div className="space-y-1.5">
                    <p className="text-neutral-400">Số tài khoản:</p>
                    <p className="text-base font-black text-white font-mono tracking-wider">
                      {bank.account}
                    </p>
                    <p className="text-neutral-400 pt-1">Chủ tài khoản:</p>
                    <p className="font-bold text-white uppercase">{bank.holder}</p>
                    <p className="text-neutral-400 pt-1">Số tiền thanh toán:</p>
                    <p className="text-sm font-black text-brand-blue tabular-nums">{formatVND(total)}</p>
                    <p className="text-neutral-400 pt-1">Nội dung chuyển khoản:</p>
                    <p className="font-mono text-amber-300 text-xs">
                      Hiển thị dạng <code className="font-bold">DH...</code> ngay sau khi bấm Đặt Hàng
                    </p>
                  </div>

                  <div className="flex flex-col items-center justify-center p-4 bg-neutral-800/80 border border-neutral-700 rounded-xl text-center space-y-2">
                    <div className="w-10 h-10 rounded-xl bg-amber-400/15 text-amber-300 flex items-center justify-center">
                      <QrCode className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <p className="text-xs font-bold text-white">
                      Mã VietQR động sẽ được tạo sau khi đặt hàng
                    </p>
                    <p className="text-[11px] text-neutral-300 leading-relaxed">
                      Mã QR chính xác kèm số tiền <span className="font-semibold text-white tabular-nums">{formatVND(total)}</span> và nội dung <code className="text-amber-300">DH...</code> sẽ hiển thị ở trang chi tiết đơn hàng.
                    </p>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Sticky Summary & Place Order Button (Cols 8-12) */}
        <div className="lg:col-span-5">
          <OrderSummaryCard
            subtotal={subtotal}
            shippingFee={shippingFee}
            appliedPromo={appliedPromo}
            onApplyPromo={applyPromo}
            onRemovePromo={removePromo}
            isCheckoutPage={true}
            onProceed={handleCreateOrder}
            proceedLoading={submitting}
            disabled={anyUnavailable}
          />
        </div>
      </div>
    </div>
  );
}

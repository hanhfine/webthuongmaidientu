'use client';

// Component quản lý sổ địa chỉ giao hàng (tối đa 5 địa chỉ) gắn trong trang /profile
import { useState } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import {
  MapPin,
  Plus,
  Pencil,
  Trash2,
  Star,
  CheckCircle2,
  AlertCircle,
  Loader2,
  User,
  Phone,
  X,
  Save,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import api from '@/lib/api';

const MAX_ADDRESSES = 5;
const LABEL_PRESETS = ['Nhà riêng', 'Văn phòng', 'Khác'];
const SAFE_LABEL_REGEX = /^[a-zA-Z0-9\sÀ-ỹ.,\-\/\(\)]+$/;
const SAFE_NAME_REGEX = /^[a-zA-Z0-9\sÀ-ỹ\.\-]+$/;
const SQLI_OR_XSS_DETECT = /['";<>\\]|--|\/\*|\*\//;
const VN_PHONE_REGEX = /^(?:0|\+?84)[0-9]{9}$/;
const SAFE_ADDRESS_REGEX = /^[a-zA-Z0-9\sÀ-ỹ,.\/\-#\(\)]+$/;

// Trả về dữ liệu biểu mẫu rỗng hoặc lấy sẵn tên và số điện thoại từ hồ sơ
function buildEmptyForm(user) {
  return {
    label: 'Nhà riêng',
    fullName: user?.fullName || '',
    phone: user?.phone || '',
    address: '',
    isDefault: false,
  };
}

// Kiểm tra dữ liệu biểu mẫu địa chỉ ở phía client cho khớp ràng buộc backend
function validateAddressForm(form) {
  const label = form.label.trim();
  const fullName = form.fullName.trim();
  const phone = form.phone.trim();
  const address = form.address.trim();

  if (label.length > 30) {
    return 'Nhãn địa chỉ tối đa 30 ký tự';
  }
  if (label && (SQLI_OR_XSS_DETECT.test(label) || !SAFE_LABEL_REGEX.test(label))) {
    return 'Nhãn địa chỉ chứa ký tự không hợp lệ';
  }
  if (fullName.length < 2 || fullName.length > 100) {
    return 'Họ tên người nhận phải từ 2 đến 100 ký tự';
  }
  if (SQLI_OR_XSS_DETECT.test(fullName) || !SAFE_NAME_REGEX.test(fullName)) {
    return 'Họ tên chứa ký tự đặc biệt không hợp lệ';
  }
  if (!VN_PHONE_REGEX.test(phone)) {
    return 'Số điện thoại không đúng định dạng (ví dụ: 0912345678 hoặc +84912345678)';
  }
  if (address.length < 5 || address.length > 250) {
    return 'Địa chỉ giao hàng phải từ 5 đến 250 ký tự';
  }
  if (SQLI_OR_XSS_DETECT.test(address) || !SAFE_ADDRESS_REGEX.test(address)) {
    return 'Địa chỉ chứa ký tự đặc biệt không hợp lệ';
  }
  return '';
}

export default function AddressBookSettings() {
  const { user, refreshUser } = useAuth();
  const toast = useToast();
  const shouldReduceMotion = useReducedMotion();

  const addresses = Array.isArray(user?.addresses) ? user.addresses : [];
  const isAtLimit = addresses.length >= MAX_ADDRESSES;

  const [formMode, setFormMode] = useState(null); // null | 'create' | 'edit'
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(() => buildEmptyForm(user));
  const [saving, setSaving] = useState(false);
  const [settingDefaultId, setSettingDefaultId] = useState(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const [feedbackError, setFeedbackError] = useState('');
  const [feedbackSuccess, setFeedbackSuccess] = useState('');

  const clearFeedback = () => {
    setFeedbackError('');
    setFeedbackSuccess('');
  };

  // Mở form thêm mới và điền sẵn thông tin liên hệ từ hồ sơ
  const handleOpenCreate = () => {
    if (isAtLimit) return;
    clearFeedback();
    setConfirmDeleteId(null);
    setEditingId(null);
    setForm({
      ...buildEmptyForm(user),
      isDefault: addresses.length === 0,
    });
    setFormMode('create');
  };

  // Mở form chỉnh sửa một địa chỉ đã lưu
  const handleOpenEdit = (item) => {
    clearFeedback();
    setConfirmDeleteId(null);
    setEditingId(item.id);
    setForm({
      label: item.label || '',
      fullName: item.fullName || '',
      phone: item.phone || '',
      address: item.address || '',
      isDefault: Boolean(item.isDefault),
    });
    setFormMode('edit');
  };

  // Đóng form thêm hoặc sửa địa chỉ
  const handleCloseForm = () => {
    setFormMode(null);
    setEditingId(null);
    setFeedbackError('');
  };

  // Cập nhật từng trường của biểu mẫu địa chỉ
  const handleFieldChange = (field, value) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    if (feedbackError) setFeedbackError('');
  };

  // Gửi yêu cầu thêm mới hoặc cập nhật địa chỉ lên backend
  const handleSaveAddress = async (e) => {
    e.preventDefault();
    clearFeedback();

    const validationError = validateAddressForm(form);
    if (validationError) {
      setFeedbackError(validationError);
      return;
    }

    const payload = {
      label: form.label.trim(),
      fullName: form.fullName.trim(),
      phone: form.phone.trim(),
      address: form.address.trim(),
      isDefault: Boolean(form.isDefault),
    };

    try {
      setSaving(true);
      if (formMode === 'edit' && editingId) {
        await api.patch(`/api/auth/addresses/${editingId}`, payload);
        await refreshUser();
        setFeedbackSuccess('Đã cập nhật địa chỉ giao hàng.');
        toast.success('Đã cập nhật địa chỉ giao hàng!');
      } else {
        await api.post('/api/auth/addresses', payload);
        await refreshUser();
        setFeedbackSuccess('Đã thêm địa chỉ giao hàng mới.');
        toast.success('Đã thêm địa chỉ giao hàng mới!');
      }
      setFormMode(null);
      setEditingId(null);
    } catch (err) {
      setFeedbackError(err?.message || 'Không thể lưu địa chỉ giao hàng');
    } finally {
      setSaving(false);
    }
  };

  // Đặt một địa chỉ đã lưu làm địa chỉ mặc định khi thanh toán
  const handleSetDefault = async (addressId) => {
    clearFeedback();
    setConfirmDeleteId(null);
    try {
      setSettingDefaultId(addressId);
      await api.patch(`/api/auth/addresses/${addressId}/default`, {});
      await refreshUser();
      setFeedbackSuccess('Đã đổi địa chỉ giao hàng mặc định.');
      toast.success('Đã đặt làm địa chỉ mặc định!');
    } catch (err) {
      setFeedbackError(err?.message || 'Không thể đặt địa chỉ mặc định');
    } finally {
      setSettingDefaultId(null);
    }
  };

  // Xóa một địa chỉ sau khi người dùng xác nhận inline 2 bước
  const handleConfirmDelete = async (addressId) => {
    clearFeedback();
    try {
      setDeletingId(addressId);
      await api.delete(`/api/auth/addresses/${addressId}`);
      await refreshUser();
      setConfirmDeleteId(null);
      if (editingId === addressId) {
        handleCloseForm();
      }
      setFeedbackSuccess('Đã xóa địa chỉ khỏi sổ địa chỉ.');
      toast.success('Đã xóa địa chỉ giao hàng!');
    } catch (err) {
      setFeedbackError(err?.message || 'Không thể xóa địa chỉ giao hàng');
    } finally {
      setDeletingId(null);
    }
  };

  const panelTransition = shouldReduceMotion
    ? { duration: 0 }
    : { duration: 0.18, ease: [0.22, 1, 0.36, 1] };

  return (
    <div className="flex-1 flex flex-col">
      {/* Tiêu đề mục Sổ địa chỉ */}
      <div className="px-6 sm:px-8 py-6 border-b border-neutral-100 dark:border-neutral-800 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-neutral-900 dark:text-white text-balance">
            Sổ địa chỉ giao hàng
          </h1>
          <p className="text-xs sm:text-sm text-neutral-500 mt-1">
            Lưu sẵn địa chỉ nhận hàng để tự động điền nhanh khi thanh toán.
          </p>
        </div>
        <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300 border border-neutral-200 dark:border-neutral-700 tabular-nums shrink-0">
          {addresses.length}/{MAX_ADDRESSES} địa chỉ
        </span>
      </div>

      {/* Nội dung danh sách & biểu mẫu inline */}
      <div className="px-6 sm:px-8 py-6 flex-1 space-y-5">
        {(feedbackError || feedbackSuccess) && (
          <div aria-live="polite">
            {feedbackError && (
              <div
                role="alert"
                className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-200 text-xs flex items-center gap-2.5"
              >
                <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{feedbackError}</span>
              </div>
            )}
            {feedbackSuccess && (
              <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-200 text-xs flex items-center gap-2.5">
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{feedbackSuccess}</span>
              </div>
            )}
          </div>
        )}

        {/* Biểu mẫu thêm / chỉnh sửa địa chỉ */}
        <AnimatePresence initial={false}>
          {formMode && (
            <motion.form
              key={`address-form-${formMode}-${editingId || 'new'}`}
              initial={{ opacity: 0, y: shouldReduceMotion ? 0 : -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: shouldReduceMotion ? 0 : -6 }}
              transition={panelTransition}
              onSubmit={handleSaveAddress}
              className="p-5 rounded-2xl bg-neutral-50/80 dark:bg-neutral-800/40 border border-neutral-200 dark:border-neutral-700 space-y-4"
            >
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-neutral-200/80 dark:border-neutral-700">
                <h2 className="text-sm font-bold text-neutral-900 dark:text-white">
                  {formMode === 'edit' ? 'Chỉnh sửa địa chỉ' : 'Thêm địa chỉ giao hàng mới'}
                </h2>
                <button
                  type="button"
                  onClick={handleCloseForm}
                  aria-label="Đóng biểu mẫu địa chỉ"
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-neutral-500 hover:bg-neutral-200/70 dark:hover:bg-neutral-700 transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>

              {/* Chọn nhanh nhãn địa chỉ */}
              <div className="space-y-2">
                <label htmlFor="address-label" className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                  Nhãn địa chỉ (tùy chọn)
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  {LABEL_PRESETS.map((preset) => {
                    const isSelected = form.label.trim() === preset;
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => handleFieldChange('label', preset)}
                        className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-brand-blue text-white border-brand-blue'
                            : 'bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-300 border-neutral-300 dark:border-neutral-600 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                        }`}
                      >
                        {preset}
                      </button>
                    );
                  })}
                  <input
                    id="address-label"
                    type="text"
                    maxLength={30}
                    value={form.label}
                    onChange={(e) => handleFieldChange('label', e.target.value)}
                    placeholder="Hoặc nhập nhãn riêng…"
                    className="flex-1 min-w-[160px] px-3 py-1.5 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-900 dark:text-white focus-visible:outline-none focus-visible:border-brand-blue focus-visible:ring-2 focus-visible:ring-brand-blue/25"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="address-fullname" className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1.5">
                    Họ và tên người nhận <span className="text-rose-500">*</span>
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
                    <input
                      id="address-fullname"
                      type="text"
                      required
                      maxLength={100}
                      value={form.fullName}
                      onChange={(e) => handleFieldChange('fullName', e.target.value)}
                      placeholder="Nguyễn Văn A"
                      className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 text-sm text-neutral-900 dark:text-white focus-visible:outline-none focus-visible:border-brand-blue focus-visible:ring-2 focus-visible:ring-brand-blue/25"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="address-phone" className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1.5">
                    Số điện thoại <span className="text-rose-500">*</span>
                  </label>
                  <div className="relative">
                    <Phone className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
                    <input
                      id="address-phone"
                      type="tel"
                      inputMode="tel"
                      required
                      value={form.phone}
                      onChange={(e) => handleFieldChange('phone', e.target.value)}
                      placeholder="0912345678"
                      className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 text-sm text-neutral-900 dark:text-white focus-visible:outline-none focus-visible:border-brand-blue focus-visible:ring-2 focus-visible:ring-brand-blue/25"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label htmlFor="address-detail" className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1.5">
                  Địa chỉ giao hàng chi tiết <span className="text-rose-500">*</span>
                </label>
                <textarea
                  id="address-detail"
                  rows={2}
                  required
                  maxLength={250}
                  value={form.address}
                  onChange={(e) => handleFieldChange('address', e.target.value)}
                  placeholder="Số nhà, tên đường, Phường/Xã, Quận/Huyện, Tỉnh/Thành phố…"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 text-sm text-neutral-900 dark:text-white focus-visible:outline-none focus-visible:border-brand-blue focus-visible:ring-2 focus-visible:ring-brand-blue/25"
                />
              </div>

              <label className="inline-flex items-center gap-2.5 text-xs font-medium text-neutral-700 dark:text-neutral-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={form.isDefault}
                  disabled={formMode === 'create' && addresses.length === 0}
                  onChange={(e) => handleFieldChange('isDefault', e.target.checked)}
                  className="rounded border-neutral-300 text-brand-blue focus:ring-brand-blue"
                />
                <span>Đặt làm địa chỉ giao hàng mặc định</span>
              </label>

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-brand-blue hover:bg-brand-blue-hover text-white text-xs sm:text-sm font-semibold transition-colors disabled:opacity-50 cursor-pointer"
                >
                  {saving ? (
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Save className="w-4 h-4" aria-hidden="true" />
                  )}
                  {saving ? 'Đang lưu…' : formMode === 'edit' ? 'Lưu cập nhật' : 'Lưu địa chỉ'}
                </button>
                <button
                  type="button"
                  onClick={handleCloseForm}
                  disabled={saving}
                  className="px-4 py-2 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300 text-xs sm:text-sm font-medium hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
                >
                  Hủy
                </button>
              </div>
            </motion.form>
          )}
        </AnimatePresence>

        {/* Trạng thái rỗng khi chưa có địa chỉ nào */}
        {addresses.length === 0 && !formMode ? (
          <div className="py-12 px-4 text-center rounded-2xl border border-dashed border-neutral-300 dark:border-neutral-700 space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-blue-50 dark:bg-blue-950/50 text-brand-blue flex items-center justify-center mx-auto">
              <MapPin className="w-6 h-6" aria-hidden="true" />
            </div>
            <div>
              <p className="text-sm font-bold text-neutral-900 dark:text-white">
                Chưa có địa chỉ nào được lưu
              </p>
              <p className="text-xs text-neutral-500 mt-1 max-w-sm mx-auto">
                Thêm địa chỉ nhà riêng hoặc văn phòng để không phải nhập lại mỗi lần đặt hàng.
              </p>
            </div>
            <button
              type="button"
              onClick={handleOpenCreate}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-brand-blue hover:bg-brand-blue-hover text-white text-xs sm:text-sm font-semibold transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              Thêm địa chỉ đầu tiên
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {addresses.map((item) => {
              const isConfirming = confirmDeleteId === item.id;
              const isDeleting = deletingId === item.id;
              const isSettingDefault = settingDefaultId === item.id;

              return (
                <div
                  key={item.id}
                  className={`p-4 sm:p-5 rounded-2xl border transition-colors ${
                    item.isDefault
                      ? 'bg-blue-50/40 dark:bg-blue-950/20 border-blue-200 dark:border-blue-800'
                      : 'bg-white dark:bg-neutral-900 border-neutral-200/90 dark:border-neutral-800'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-neutral-900 dark:text-white">
                          {item.fullName}
                        </span>
                        <span className="text-xs font-medium text-neutral-500 tabular-nums">
                          • {item.phone}
                        </span>
                        {item.label && (
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300 border border-neutral-200 dark:border-neutral-700">
                            {item.label}
                          </span>
                        )}
                        {item.isDefault && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-blue-100 dark:bg-blue-950/70 text-brand-blue border border-blue-200 dark:border-blue-800">
                            <Star className="w-3 h-3 fill-current" aria-hidden="true" />
                            Mặc định
                          </span>
                        )}
                      </div>
                      <p className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-300 leading-relaxed break-words">
                        {item.address}
                      </p>
                    </div>

                    {/* Nhóm nút thao tác và xác nhận xóa 2 bước inline */}
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {isConfirming ? (
                        <>
                          <button
                            type="button"
                            disabled={isDeleting}
                            onClick={() => handleConfirmDelete(item.id)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
                          >
                            {isDeleting && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
                            Xác nhận xóa
                          </button>
                          <button
                            type="button"
                            disabled={isDeleting}
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300 text-xs font-medium hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
                          >
                            Hủy
                          </button>
                        </>
                      ) : (
                        <>
                          {!item.isDefault && (
                            <button
                              type="button"
                              disabled={isSettingDefault}
                              onClick={() => handleSetDefault(item.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs font-semibold text-neutral-700 dark:text-neutral-300 hover:border-brand-blue hover:text-brand-blue transition-colors disabled:opacity-50 cursor-pointer"
                            >
                              {isSettingDefault && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
                              Đặt mặc định
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleOpenEdit(item)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs font-semibold text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                            Sửa
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(item.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs font-semibold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            Xóa
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Thanh hành động thêm địa chỉ mới neo đáy đồng bộ với các tab khác */}
      <div className="px-6 sm:px-8 py-5 bg-neutral-50/70 dark:bg-neutral-800/30 border-t border-neutral-100 dark:border-neutral-800 mt-auto flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={handleOpenCreate}
          disabled={isAtLimit || formMode === 'create'}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-brand-blue hover:bg-brand-blue-hover text-white text-sm font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
        >
          <Plus className="w-4 h-4" aria-hidden="true" />
          Thêm địa chỉ mới
        </button>
        {isAtLimit && (
          <p className="text-xs text-amber-700 dark:text-amber-400 font-medium">
            Đã đạt giới hạn tối đa {MAX_ADDRESSES} địa chỉ. Vui lòng xóa bớt để thêm mới.
          </p>
        )}
      </div>
    </div>
  );
}

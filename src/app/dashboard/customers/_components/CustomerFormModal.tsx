"use client";

import { useState, useEffect } from "react";
import { X, Loader2, User, Phone, Mail, MapPin, Building2 } from "lucide-react";
import { CustomerType } from "@prisma/client";
import { createCustomer, updateCustomer } from "@/lib/actions/customer.actions";
import type {
  CreateCustomerInput,
  UpdateCustomerInput,
} from "@/lib/validations/customer.schema";
import { useModalChrome } from "@/components/ui/useModalChrome";

interface Customer {
  id: string;
  code: string;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  province: string | null;
  type: CustomerType;
  isActive: boolean;
}

interface CustomerFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (message: string) => void;
  customer?: Customer;
  mode: "create" | "edit";
}

export function CustomerFormModal({
  isOpen,
  onClose,
  onSuccess,
  customer,
  mode,
}: CustomerFormModalProps) {
  const modalRef = useModalChrome(onClose, isOpen);
  const [loading, setLoading] = useState(false);
  const [formError, setFormError] = useState("");
  const [formData, setFormData] = useState<CreateCustomerInput>({
    name: "",
    phone: "",
    email: "",
    address: "",
    city: "",
    province: "",
    type: CustomerType.REGULER,
  });

  // Reset form when modal opens/closes or customer changes
  useEffect(() => {
    if (isOpen) {
      if (mode === "edit" && customer) {
        setFormData({
          name: customer.name,
          phone: customer.phone || "",
          email: customer.email || "",
          address: customer.address || "",
          city: customer.city || "",
          province: customer.province || "",
          type: customer.type,
        });
      } else {
        setFormData({
          name: "",
          phone: "",
          email: "",
          address: "",
          city: "",
          province: "",
          type: CustomerType.REGULER,
        });
      }
    }
  }, [isOpen, mode, customer]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError("");
    // Validasi bahasa Indonesia sendiri — atribut required browser
    // menampilkan pesan Inggris bawaan ("Please fill out this field").
    if (String(formData.name || "").trim().length < 3) {
      setFormError("Nama customer wajib diisi (minimal 3 karakter).");
      return;
    }
    if (formData.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(formData.email).trim())) {
      setFormError("Format email tidak valid.");
      return;
    }
    setLoading(true);

    try {
      let result;

      if (mode === "create") {
        result = await createCustomer(formData);
      } else {
        result = await updateCustomer(
          customer!.id,
          formData as UpdateCustomerInput
        );
      }

      if (result.success) {
        onSuccess(
          result.message ||
            `Customer berhasil ${mode === "create" ? "ditambahkan" : "diperbarui"}!`
        );
        onClose();
      } else {
        // C-014: sebelumnya alert() native — kini banner inline di dekat
        // tombol Simpan, supaya gagal simpan terlihat tanpa dialog sistem.
        setFormError(result.error || "Terjadi kesalahan");
      }
    } catch (error) {
      console.error("Error submitting customer:", error);
      setFormError("Terjadi kesalahan saat menyimpan customer");
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div ref={modalRef} tabIndex={-1} role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()} className="modal-container w-full max-w-2xl max-h-[90vh] overflow-y-auto animate-slide-up">
        {/* Header */}
        <div className="sticky top-0 bg-[#1C1917]/85 backdrop-blur-sm border-b border-white/10 p-6 flex items-center justify-between z-10">
          <div>
            <h2 className="text-2xl font-bold text-stone-100">
              {mode === "create" ? "Tambah Customer Baru" : "Edit Customer"}
            </h2>
            <p className="text-sm text-stone-400 mt-1">
              {mode === "create"
                ? "Isi informasi customer yang akan ditambahkan"
                : `Edit data customer: ${customer?.code}`}
            </p>
          </div>
          <button
            onClick={onClose}
            disabled={loading}
            className="flex shrink-0 items-center justify-center w-8 h-8 rounded-full bg-white/10 text-stone-400 hover:bg-white/15 hover:text-stone-300 transition-colors disabled:opacity-50"
          >
            <X className="w-5 h-5 text-stone-400" />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} noValidate className="p-6 space-y-6">
          {/* Basic Information Section */}
          <div>
            <h3 className="text-lg font-semibold text-stone-100 mb-4 flex items-center gap-2">
              <User className="w-5 h-5 text-[#E5484D]" />
              Informasi Dasar
            </h3>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Customer Name */}
              <div className="md:col-span-2">
                <label className="label mb-2">
                  Nama Customer <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  value={formData.name}
                  onChange={(e) =>
                    setFormData({ ...formData, name: e.target.value })
                  }
                  placeholder="Contoh: PT. Sumber Jaya"
                  aria-required="true"
                  className="glass-input"
                  disabled={loading}
                />
              </div>

              {/* Customer Type */}
              <div>
                <label className="label mb-2">
                  Tipe Customer <span className="text-red-500">*</span>
                </label>
                <select
                  value={formData.type}
                  onChange={(e) =>
                    setFormData({
                      ...formData,
                      type: e.target.value as CustomerType,
                    })
                  }
                  aria-required="true"
                  className="glass-input [color-scheme:dark]"
                  disabled={loading}
                >
                  <option value={CustomerType.REGULER}>Reguler</option>
                  <option value={CustomerType.GROSIR}>Grosir</option>
                  <option value={CustomerType.PROYEK}>Proyek</option>
                </select>
                <p className="text-xs text-stone-400 mt-1">
                  {formData.type === CustomerType.REGULER &&
                    "Customer dengan pembelian normal"}
                  {formData.type === CustomerType.GROSIR &&
                    "Customer dengan pembelian dalam jumlah besar"}
                  {formData.type === CustomerType.PROYEK &&
                    "Customer untuk proyek khusus"}
                </p>
              </div>

              {/* Phone */}
              <div>
                <label className="label mb-2">
                  <Phone className="w-4 h-4 inline mr-1" />
                  Nomor Telepon
                </label>
                <input
                  type="tel"
                  value={formData.phone}
                  onChange={(e) =>
                    setFormData({ ...formData, phone: e.target.value })
                  }
                  placeholder="08123456789"
                  className="glass-input"
                  disabled={loading}
                />
              </div>

              {/* Email */}
              <div className="md:col-span-2">
                <label className="label mb-2">
                  <Mail className="w-4 h-4 inline mr-1" />
                  Email
                </label>
                <input
                  type="email"
                  value={formData.email}
                  onChange={(e) =>
                    setFormData({ ...formData, email: e.target.value })
                  }
                  placeholder="customer@example.com"
                  className="glass-input"
                  disabled={loading}
                />
              </div>
            </div>
          </div>

          {/* Address Section */}
          <div>
            <h3 className="text-lg font-semibold text-stone-100 mb-4 flex items-center gap-2">
              <MapPin className="w-5 h-5 text-[#E5484D]" />
              Alamat
            </h3>

            <div className="space-y-4">
              {/* Address */}
              <div>
                <label className="label mb-2">
                  Alamat Lengkap
                </label>
                <textarea
                  value={formData.address}
                  onChange={(e) =>
                    setFormData({ ...formData, address: e.target.value })
                  }
                  placeholder="Jl. Contoh No. 123"
                  rows={3}
                  className="glass-input resize-none"
                  disabled={loading}
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* City */}
                <div>
                  <label className="label mb-2">
                    <Building2 className="w-4 h-4 inline mr-1" />
                    Kota/Kabupaten
                  </label>
                  <input
                    type="text"
                    value={formData.city}
                    onChange={(e) =>
                      setFormData({ ...formData, city: e.target.value })
                    }
                    placeholder="Contoh: Jakarta"
                    className="glass-input"
                    disabled={loading}
                  />
                </div>

                {/* Province */}
                <div>
                  <label className="label mb-2">
                    <Building2 className="w-4 h-4 inline mr-1" />
                    Provinsi
                  </label>
                  <input
                    type="text"
                    value={formData.province}
                    onChange={(e) =>
                      setFormData({ ...formData, province: e.target.value })
                    }
                    placeholder="Contoh: DKI Jakarta"
                    className="glass-input"
                    disabled={loading}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Error simpan — tampil di dekat tombol submit */}
          {formError && (
            <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-300" role="alert">
              {formError}
            </div>
          )}

          {/* Actions */}
          <div className="flex gap-3 pt-6 -mx-6 -mb-6 px-6 pb-6 bg-white/5 border-t border-white/10 rounded-b-3xl">
            <button
              type="button"
              onClick={onClose}
              disabled={loading}
              className="flex-1 btn-secondary"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={loading}
              className="flex-1 btn-primary flex items-center justify-center gap-2"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Menyimpan...</span>
                </>
              ) : (
                <span>
                  {mode === "create" ? "Tambah Customer" : "Simpan Perubahan"}
                </span>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
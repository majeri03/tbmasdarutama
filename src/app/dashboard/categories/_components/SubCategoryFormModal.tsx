"use client";

import { useState, useEffect } from "react";
import { useForm } from "react-hook-form";
import { X, Save, Loader2, Folder } from "lucide-react";
import { createSubCategory, updateSubCategory, getCategoriesForSelect } from "@/lib/actions/category.actions";
import { useModalChrome } from "@/components/ui/useModalChrome";

interface SubCategoryFormModalProps {
  subCategory?: {
    id: string;
    name: string;
    description: string | null;
    categoryId: string;
  };
  preSelectedCategoryId?: string;
  onClose: () => void;
  onSuccess: (message: string) => void;
  onError: (error: string) => void;
}

export function SubCategoryFormModal({
  subCategory,
  preSelectedCategoryId,
  onClose,
  onSuccess,
  onError,
}: SubCategoryFormModalProps) {
  const modalRef = useModalChrome(onClose);
  const [loading, setLoading] = useState(false);
  const [categories, setCategories] = useState<{ id: string; name: string }[]>([]);
  const [loadingCategories, setLoadingCategories] = useState(true);
  const isEdit = !!subCategory;

  const {
    register,
    handleSubmit,
    formState: { errors },
    reset,
    setValue,
  } = useForm({
    defaultValues: {
      name: subCategory?.name || "",
      description: subCategory?.description || "",
      categoryId: subCategory?.categoryId || preSelectedCategoryId || "",
    },
  });

  // Fetch categories for select
  useEffect(() => {
    const fetchCategories = async () => {
      setLoadingCategories(true);
      try {
        const result = await getCategoriesForSelect();
        if (result.success) {
          setCategories(result.data);
        }
      } catch {
        onError("Gagal memuat data kategori");
      } finally {
        setLoadingCategories(false);
      }
    };

    fetchCategories();
  }, [onError]);

  useEffect(() => {
    if (subCategory) {
      reset({
        name: subCategory.name,
        description: subCategory.description || "",
        categoryId: subCategory.categoryId,
      });
    }
  }, [subCategory, reset]);

  // WS-F item 7 — dulu dropdown kategori di mode Edit tampil
  // "Pilih Kategori" walau subCategory.categoryId sudah benar. Penyebabnya
  // balapan (race): nilai categoryId dipasang react-hook-form saat modal
  // mount, tapi daftar <option> kategori baru tiba belakangan (async
  // getCategoriesForSelect). Saat nilai dipasang, belum ada <option> yang
  // cocok, jadi browser membuang pilihan itu — dan menambah <option>
  // belakangan tidak mengembalikannya. Perbaikan: begitu daftar kategori
  // selesai dimuat, pasang ulang nilai kategori induk saat ini (atau
  // kategori yang sudah dipilih sebelumnya untuk mode Tambah).
  // Kalau kategori induknya sudah tidak ada di daftar (mis. dihapus),
  // nilai sengaja tidak dipasang supaya pengguna wajib memilih ulang.
  const parentCategoryId = subCategory?.categoryId || preSelectedCategoryId || "";
  useEffect(() => {
    if (!loadingCategories && parentCategoryId) {
      if (categories.some((category) => category.id === parentCategoryId)) {
        setValue("categoryId", parentCategoryId);
      }
    }
  }, [loadingCategories, categories, parentCategoryId, setValue]);

  const onSubmit = async (data: { name: string; description: string; categoryId: string }) => {
    setLoading(true);

    try {
      const formData = {
        name: data.name.trim(),
        description: data.description?.trim() || null,
        categoryId: data.categoryId,
      };

      const result = isEdit
        ? await updateSubCategory(subCategory.id, formData)
        : await createSubCategory(formData);

      if (result.success) {
        onSuccess(result.message!);
        onClose();
        reset();
      } else {
        onError(result.error!);
      }
    } catch {
      onError("Terjadi kesalahan. Silakan coba lagi.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div ref={modalRef} tabIndex={-1} role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()} className="modal-container p-6 w-full max-w-lg animate-slide-up">
        <div className="flex items-start justify-between mb-6">
          <div className="flex items-center gap-3">
            <div
              className="p-3 rounded-xl"
              style={{
                background: "rgba(127, 29, 29, 0.08)",
                border: "1px solid rgba(127, 29, 29, 0.3)",
              }}
            >
              <Folder className="w-6 h-6 text-[#E5484D]" />
            </div>
            <div>
              <h3 className="text-xl font-semibold tracking-tight text-stone-100">
                {isEdit ? "Edit Sub-Kategori" : "Tambah Sub-Kategori"}
              </h3>
              <p className="text-sm text-stone-400 mt-0.5">
                {isEdit
                  ? "Perbarui informasi sub-kategori"
                  : "Tambahkan sub-kategori produk baru"}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            disabled={loading}
            className="flex shrink-0 items-center justify-center w-8 h-8 rounded-full bg-white/10 text-stone-400 hover:bg-white/15 hover:text-stone-300 transition-colors disabled:opacity-50"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-5">
          {/* Kategori Parent */}
          <div className="space-y-2">
            <label
              htmlFor="categoryId"
              className="label"
            >
              Kategori <span className="text-red-500">*</span>
            </label>
            <select
              id="categoryId"
              className="glass-input [color-scheme:dark]"
              disabled={loading || loadingCategories}
              {...register("categoryId", {
                required: "Kategori wajib dipilih",
              })}
            >
              <option value="">
                {loadingCategories ? "Memuat kategori..." : "Pilih Kategori"}
              </option>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </select>
            {errors.categoryId && (
              <p className="text-xs text-red-300 mt-1 flex items-center gap-1">
                <X className="w-3 h-3" />
                {errors.categoryId.message}
              </p>
            )}
          </div>

          {/* Nama Sub-Kategori */}
          <div className="space-y-2">
            <label
              htmlFor="name"
              className="label"
            >
              Nama Sub-Kategori <span className="text-red-500">*</span>
            </label>
            <input
              id="name"
              type="text"
              placeholder="Contoh: Semen, Cat, Paku"
              className="glass-input"
              disabled={loading}
              {...register("name", {
                required: "Nama sub-kategori wajib diisi",
                maxLength: {
                  value: 100,
                  message: "Nama maksimal 100 karakter",
                },
              })}
            />
            {errors.name && (
              <p className="text-xs text-red-300 mt-1 flex items-center gap-1">
                <X className="w-3 h-3" />
                {errors.name.message}
              </p>
            )}
          </div>

          {/* Deskripsi */}
          <div className="space-y-2">
            <label
              htmlFor="description"
              className="label"
            >
              Deskripsi <span className="text-stone-500">(Opsional)</span>
            </label>
            <textarea
              id="description"
              rows={3}
              placeholder="Tambahkan deskripsi sub-kategori (opsional)"
              className="glass-input resize-none"
              disabled={loading}
              {...register("description", {
                maxLength: {
                  value: 500,
                  message: "Deskripsi maksimal 500 karakter",
                },
              })}
            />
            {errors.description && (
              <p className="text-xs text-red-300 mt-1 flex items-center gap-1">
                <X className="w-3 h-3" />
                {errors.description.message}
              </p>
            )}
          </div>

          {/* Actions */}
          <div className="flex gap-3 pt-4 -mx-6 -mb-6 px-6 pb-6 bg-white/5 border-t border-white/10 rounded-b-3xl">
            <button
              type="button"
              onClick={onClose}
              disabled={loading}
              className="btn-secondary flex-1"
            >
              Batal
            </button>
            <button type="submit" disabled={loading || loadingCategories} className="btn-primary flex-1">
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>{isEdit ? "Menyimpan..." : "Menambahkan..."}</span>
                </>
              ) : (
                <>
                  <Save className="w-4 h-4" />
                  <span>{isEdit ? "Simpan Perubahan" : "Tambah Sub-Kategori"}</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
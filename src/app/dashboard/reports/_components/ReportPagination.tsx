"use client";

import {
  reportRowsRange,
  type ReportPaginationInfo,
} from "@/lib/pure/report-dashboard-definitions";

/**
 * Keterangan kelengkapan daftar laporan. Ditaruh DI DALAM area cetak
 * (#print-content) supaya ikut tercetak/terunduh PDF: daftar yang hanya
 * memuat satu halaman tidak boleh terlihat seperti daftar lengkap.
 * Ringkasan laporan dihitung server dari agregat seluruh baris, jadi
 * ringkasan tetap benar walau daftarnya satu halaman.
 */
export function ReportRowsNotice({
  pagination,
  shown,
  label = "baris",
}: {
  pagination?: ReportPaginationInfo | null;
  shown: number;
  label?: string;
}) {
  if (!pagination) return null;
  const range = reportRowsRange({
    page: pagination.page,
    pageSize: pagination.pageSize,
    shown,
    total: pagination.total,
  });
  if (!range.isPartial) {
    return (
      <p className="mb-4 text-xs text-stone-400 print:text-gray-600">
        Menampilkan semua {range.total} {label}.
      </p>
    );
  }
  return (
    <div
      role="alert"
      className="mb-4 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-200 print:border-amber-700 print:bg-amber-50 print:text-amber-900"
    >
      <strong>Perhatian:</strong> daftar ini hanya menampilkan {label}{" "}
      {range.from}–{range.to} dari {range.total} {label} (halaman{" "}
      {pagination.page} dari {pagination.totalPages}). Ringkasan di atas
      dihitung dari semua {range.total} {label}. Cetak/PDF hanya memuat
      halaman ini — gunakan tombol halaman di bawah laporan untuk
      melihat dan mencetak halaman lainnya.
    </div>
  );
}

/** Tombol halaman laporan (layar saja, tidak ikut tercetak). */
export default function ReportPagination({
  pagination,
  shown,
  onPageChange,
  disabled = false,
  label = "baris",
}: {
  pagination?: ReportPaginationInfo | null;
  shown: number;
  onPageChange: (page: number) => void;
  disabled?: boolean;
  label?: string;
}) {
  if (!pagination || pagination.totalPages <= 1) return null;
  const range = reportRowsRange({
    page: pagination.page,
    pageSize: pagination.pageSize,
    shown,
    total: pagination.total,
  });
  const buttonClass =
    "inline-flex min-h-[44px] items-center rounded-lg border border-white/15 bg-white/[0.06] px-4 py-2 text-sm font-semibold text-stone-100 hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50";
  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 print:hidden">
      <p className="text-sm text-stone-400">
        Menampilkan {label} {range.from}–{range.to} dari {range.total}{" "}
        {label}
      </p>
      <div className="flex items-center gap-2">
        <button
          type="button"
          className={buttonClass}
          disabled={disabled || pagination.page <= 1}
          onClick={() => onPageChange(pagination.page - 1)}
        >
          Sebelumnya
        </button>
        <span className="text-sm text-stone-300">
          Halaman {pagination.page} dari {pagination.totalPages}
        </span>
        <button
          type="button"
          className={buttonClass}
          disabled={disabled || pagination.page >= pagination.totalPages}
          onClick={() => onPageChange(pagination.page + 1)}
        >
          Berikutnya
        </button>
      </div>
    </div>
  );
}

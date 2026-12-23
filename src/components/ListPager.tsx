"use client";

/**
 * Pager daftar sederhana (Sebelumnya/Berikutnya + keterangan rentang)
 * untuk daftar yang datanya diambil per halaman dari server, supaya
 * baris di luar halaman pertama tidak terpotong diam-diam.
 */
export function ListPager({
  page,
  totalPages,
  total,
  pageSize,
  label,
  disabled,
  onPageChange,
}: {
  page: number;
  totalPages: number;
  total: number;
  pageSize: number;
  label: string;
  disabled?: boolean;
  onPageChange: (page: number) => void;
}) {
  if (total === 0) return null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-1 py-3">
      <p className="text-sm text-stone-400">
        Menampilkan {from}–{to} dari {total} {label}
      </p>
      {totalPages > 1 && (
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onPageChange(page - 1)}
            disabled={disabled || page <= 1}
            className="btn-secondary min-h-[44px] disabled:opacity-50"
          >
            Sebelumnya
          </button>
          <span className="text-sm text-stone-400">
            Halaman {page} dari {totalPages}
          </span>
          <button
            type="button"
            onClick={() => onPageChange(page + 1)}
            disabled={disabled || page >= totalPages}
            className="btn-secondary min-h-[44px] disabled:opacity-50"
          >
            Berikutnya
          </button>
        </div>
      )}
    </div>
  );
}

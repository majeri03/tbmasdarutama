/**
 * Penjaga hapus file storage (murni, tanpa I/O).
 *
 * - File berstatus ACTIVE masih terpasang ke pemiliknya (foto produk,
 *   bukti kirim, hero, logo) — menghapusnya dari halaman Penyimpanan
 *   membuat tampilan/bukti rusak. File harus dilepas dulu dari
 *   pemiliknya; pelepasan itu sendiri yang menghapus file dari R2.
 *   Status lain (ORPHANED/PENDING/DELETE_FAILED/DELETED) boleh dihapus.
 * - Cleanup massal wajib batas umur minimum 30 hari. Nilai 0 dulu
 *   berarti "semua umur" sehingga satu klik bisa menghapus seluruh
 *   foto produk/bukti yang masih dipakai hari itu juga.
 */
export const MIN_CLEANUP_OLDER_THAN_DAYS = 30;
export const MAX_CLEANUP_OLDER_THAN_DAYS = 365;

export function r2FileDeleteRejection(status: string | null | undefined): string | null {
  if (status === "ACTIVE") {
    return "File ini masih dipakai (status ACTIVE) dan tidak bisa dihapus dari halaman Penyimpanan. Lepas dulu file dari pemiliknya (foto produk / bukti surat jalan / hero / logo), file akan ikut terhapus.";
  }
  return null;
}

export function cleanupDaysRejection(days: number): string | null {
  if (!Number.isInteger(days)) {
    return `olderThanDays wajib bilangan bulat ${MIN_CLEANUP_OLDER_THAN_DAYS}–${MAX_CLEANUP_OLDER_THAN_DAYS} (hari).`;
  }
  if (days < MIN_CLEANUP_OLDER_THAN_DAYS || days > MAX_CLEANUP_OLDER_THAN_DAYS) {
    return `Cleanup massal hanya untuk file berumur lebih dari ${MIN_CLEANUP_OLDER_THAN_DAYS} hari (maksimal ${MAX_CLEANUP_OLDER_THAN_DAYS}). Nilai ${days} ditolak supaya file yang masih dipakai tidak ikut terhapus.`;
  }
  return null;
}

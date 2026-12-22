/**
 * Harga beli (buyPrice) dan turunan nilai modal hanya untuk ADMIN dan
 * SUPER_ADMIN. KASIR tetap boleh membaca produk, penjualan, invoice,
 * surat jalan, dan piutang — tetapi harga beli tidak boleh ikut
 * terkirim ke klien, termasuk lewat snapshot HPP di item penjualan
 * dan total nilai modal stok.
 *
 * Semua jalur web yang mengembalikan data produk/stok/item penjualan
 * ke klien harus melewati helper di file ini, supaya aturannya satu
 * tempat dan tidak bolong lagi di jalur baru. Role yang tidak dikenal
 * atau kosong diperlakukan seperti KASIR (tidak boleh lihat).
 */

export function canViewBuyPrice(role: string | null | undefined): boolean {
  const normalized = (role ?? "").toUpperCase();
  return normalized === "ADMIN" || normalized === "SUPER_ADMIN";
}

/**
 * Nilai harga beli yang boleh dikirim ke klien untuk role ini.
 * ADMIN/SUPER_ADMIN menerima nilai aslinya sebagai number; role lain
 * menerima 0 (pola yang sudah dipakai getProducts/getProductById,
 * supaya bentuk data di klien tidak berubah).
 */
export function buyPriceForRole(
  role: string | null | undefined,
  value: unknown
): number {
  if (!canViewBuyPrice(role)) return 0;
  const num = Number(value ?? 0);
  return Number.isFinite(num) ? num : 0;
}

/**
 * Salin satu baris satuan produk / item penjualan dengan buyPrice
 * yang sudah disaring per role. Field lain diteruskan apa adanya.
 */
export function withBuyPriceForRole<T extends { buyPrice: unknown }>(
  row: T,
  role: string | null | undefined
): Omit<T, "buyPrice"> & { buyPrice: number } {
  return {
    ...row,
    buyPrice: buyPriceForRole(role, row.buyPrice),
  };
}

/**
 * Statistik stok untuk klien: totalBuyValue (nilai modal seluruh
 * stok) di-nol-kan untuk role yang tidak boleh melihat harga beli.
 * totalSellValue tetap dikirim — harga jual memang diketahui kasir.
 */
export function stockStatisticsForRole<
  T extends { totalBuyValue: number }
>(statistics: T, role: string | null | undefined): T {
  if (canViewBuyPrice(role)) return statistics;
  return { ...statistics, totalBuyValue: 0 };
}

/**
 * Helper murni perbaikan anomali live (20 Des 2026): nomor pembayaran
 * piutang, movement stok yang tidak boleh dihapus, deteksi barcode POS,
 * baris akses halaman terakhir, dan alasan perubahan poin manual.
 * Semua fungsi di sini tanpa akses database supaya bisa diuji Vitest.
 */

const WITA_OFFSET_MS = 8 * 60 * 60 * 1000;

/** Kode tanggal YYYYMMDD menurut kalender WITA dari sebuah instant. */
export function witaDateCode(date: Date): string {
  const wita = new Date(date.getTime() + WITA_OFFSET_MS);
  const y = wita.getUTCFullYear();
  const m = String(wita.getUTCMonth() + 1).padStart(2, "0");
  const d = String(wita.getUTCDate()).padStart(2, "0");
  return `${y}${m}${d}`;
}

/**
 * Nomor pembayaran berikutnya: PAY-YYYYMMDD-NNN dengan tanggal =
 * tanggal pembayaran sebenarnya (kalender WITA), urutan dihitung dari
 * nomor yang sudah ada pada tanggal yang sama.
 *
 * Dulu nomor piutang customer dibuat dari pembayaran terakhir + 1
 * atas seluruh digitnya, sehingga format lama PAY-20261130005 terus
 * bertambah menjadi ...006, ...007 — kode tanggalnya membeku di
 * 30 Nov walau dibayar Desember. Format baru sama dengan pembayaran
 * utang supplier yang sudah benar. Nomor lama tanpa tanda pisah
 * (PAY-20261219005) tetap terbaca urutannya supaya tidak bentrok.
 */
export function nextDebtPaymentNumber(
  paymentDate: Date,
  existingNumbers: string[]
): string {
  const prefix = `PAY-${witaDateCode(paymentDate)}`;
  let maxSeq = 0;
  for (const num of existingNumbers) {
    if (!num.startsWith(prefix)) continue;
    const suffix = num.slice(prefix.length).replace(/^-/, "");
    if (!/^\d+$/.test(suffix)) continue;
    const seq = parseInt(suffix, 10);
    if (Number.isFinite(seq) && seq > maxSeq) maxSeq = seq;
  }
  return `${prefix}-${String(maxSeq + 1).padStart(3, "0")}`;
}

/** Awalan nomor pembayaran untuk tanggal tertentu (query startsWith). */
export function debtPaymentNumberPrefix(paymentDate: Date): string {
  return `PAY-${witaDateCode(paymentDate)}`;
}

/**
 * Movement stok dari transaksi (penjualan/pembelian/pengiriman) tidak
 * boleh dihapus dari riwayat stok — menghapusnya memutus jejak audit.
 * Daftar ini satu-satunya sumber: dipakai server (penolakan) dan
 * tampilan (tombol Hapus disembunyikan).
 */
export const PROTECTED_STOCK_REFERENCE_TYPES = [
  "Sale",
  "Sale Edit",
  "Sale Cancellation",
  "POS_SALE",
  "Purchase",
  "WaOrder",
  "DELIVERY_ORDER",
] as const;

export function isProtectedStockMovement(
  referenceType: string | null | undefined
): boolean {
  if (!referenceType) return false;
  return (PROTECTED_STOCK_REFERENCE_TYPES as readonly string[]).includes(
    referenceType
  );
}

/**
 * Deteksi barcode scanner POS mendengarkan ketikan di seluruh halaman.
 * Ketikan di kolom isian mana pun (pencarian customer, jumlah bayar,
 * catatan, dll.) BUKAN scan barcode — dulu hanya kolom pencarian
 * produk yang dikecualikan, sehingga mengetik di pencarian customer
 * lalu Enter memicu toast "Produk tidak ditemukan atau stock habis".
 */
export function shouldIgnoreBarcodeKey(target: {
  tagName?: string | null;
  isContentEditable?: boolean | null;
} | null | undefined): boolean {
  if (!target) return false;
  if (target.isContentEditable) return true;
  const tag = (target.tagName || "").toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

export interface PageAccessRuleLike {
  updatedAt: Date | string;
  updatedBy: string | null;
}

/**
 * Baris akses halaman yang paling baru diubah di antara Admin/Kasir.
 * Dulu logikanya terbalik: bila Kasir yang terakhir diubah, yang
 * ditampilkan justru tanggal lama milik Admin.
 */
export function latestPageAccessRule<T extends PageAccessRuleLike>(
  rules: Array<T | null | undefined>
): T | null {
  let latest: T | null = null;
  for (const rule of rules) {
    if (!rule) continue;
    if (
      !latest ||
      new Date(rule.updatedAt).getTime() > new Date(latest.updatedAt).getTime()
    ) {
      latest = rule;
    }
  }
  return latest;
}

/**
 * Alasan perubahan poin manual wajib diisi (minimal 3 karakter sesudah
 * trim). Mengembalikan alasan bersih, atau null bila tidak sah.
 */
export function cleanPointsReason(reason: unknown): string | null {
  if (typeof reason !== "string") return null;
  const trimmed = reason.trim();
  if (trimmed.length < 3) return null;
  return trimmed.slice(0, 500);
}

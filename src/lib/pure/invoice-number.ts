/**
 * Nomor invoice MURNI (round 2, P1 + WEB-QLT-04).
 *
 * Masalah lama: generator memakai `orderBy: { invoiceNumber: "desc" }`
 * — urutan LEKSIKAL. Dengan padding 4 digit itu benar sampai 9.999
 * invoice/hari; di atas itu "INV-...-10000" < "INV-...-9999" secara
 * leksikal dan nomor bisa tabrakan (diperbaiki diam-diam oleh
 * `withUniqueRetry`, tapi tetap salah).
 *
 * `nextInvoiceNumber` menghitung suffix NUMERIK maksimum dari semua
 * nomor yang sudah ada hari itu, lalu +1. Dipakai semua generator
 * (web `sale.actions.ts`, bot `sales/route.ts`, dan generator auto-sale
 * di `delivery-order.actions.ts`).
 */

const INVOICE_SUFFIX_RE = /(\d+)\s*$/;

/** Ambil suffix numerik dari satu nomor invoice, atau null bila tidak ada. */
export function invoiceNumberSuffix(invoiceNumber: string): number | null {
  const match = INVOICE_SUFFIX_RE.exec(invoiceNumber.trim());
  if (!match) return null;
  const n = parseInt(match[1], 10);
  return Number.isFinite(n) ? n : null;
}

/**
 * Nomor invoice berikutnya untuk satu hari: `INV-<datePrefix>-NNNN`
 * dengan N = suffix numerik maksimum yang sudah ada + 1 (min 1),
 * padding 4 digit. `existingNumbers` = semua nomor hari itu (hanya
 * kolom invoiceNumber — dibatasi satu hari, jadi kecil).
 */
export function nextInvoiceNumber(
  existingNumbers: string[],
  datePrefix: string
): string {
  let max = 0;
  for (const num of existingNumbers) {
    const suffix = invoiceNumberSuffix(num);
    if (suffix !== null && suffix > max) max = suffix;
  }
  return `INV-${datePrefix}-${String(max + 1).padStart(4, "0")}`;
}

import { Decimal } from "@prisma/client/runtime/library";

/**
 * Convert Prisma Decimal to number
 */
export function decimalToNumber(decimal: number | Decimal): number {
  if (typeof decimal === "number") {
    return decimal;
  }
  return parseFloat(decimal.toString());
}

// FIX AUDIT (9 Des 2026, LOG-506/C-017): format Rupiah/tanggal kanon
// ada di src/lib/pure/format-id.ts (satu sumber kebenaran) — fungsi di
// sini dipertahankan sebagai API, tapi mendelegasikan ke sana supaya
// web, PDF, dan invoice bot menampilkan angka/tanggal yang sama.
// FIX AUDIT (9 Des 2026, LOG-507): tanggal invalid mengembalikan "-"
// (dulu Intl melempar RangeError -> crash 500 di pemanggil).
import { formatRupiah, formatTanggalWita, formatTanggalJamWita } from "@/lib/pure/format-id";

/**
 * Format currency (Rupiah) — "Rp 78.000" (spasi biasa, kanon C-017).
 */
export function formatCurrency(amount: number | Decimal): string {
  const numericAmount = typeof amount === "number" ? amount : decimalToNumber(amount);
  return formatRupiah(numericAmount);
}

/**
 * Format date to Indonesian format (WITA) — tanggal invalid -> "-".
 */
export function formatDate(date: Date | string): string {
  return formatTanggalWita(date);
}

/**
 * Format date time to Indonesian format (WITA) — tanggal invalid -> "-".
 */
export function formatDateTime(date: Date | string): string {
  return formatTanggalJamWita(date);
}

/**
 * Truncate string with ellipsis
 */
export function truncate(str: string, length: number): string {
  if (str.length <= length) return str;
  return str.slice(0, length) + "...";
}

/**
 * Calculate percentage
 */
export function calculatePercentage(value: number, total: number): number {
  if (total === 0) return 0;
  return Math.round((value / total) * 100);
}

/**
 * Generate random string
 */
export function generateRandomString(length: number = 8): string {
  // Alfabet lengkap 62 karakter, dibangun dari rentang kode karakter:
  // A-Z (65-90), a-z (97-122), 0-9 (48-57) — urutan sama seperti alfabet biasa.
  let chars = "";
  for (const [start, end] of [
    [65, 90],
    [97, 122],
    [48, 57],
  ] as const) {
    for (let code = start; code <= end; code++) {
      chars += String.fromCharCode(code);
    }
  }
  let result = "";
  for (let i = 0; i < length; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
}

/**
 * Debounce function
 */
export function debounce<T extends (...args: unknown[]) => unknown>(
  func: T,
  wait: number
): (...args: Parameters<T>) => void {
  let timeout: NodeJS.Timeout | null = null;
  return (...args: Parameters<T>) => {
    if (timeout) clearTimeout(timeout);
    timeout = setTimeout(() => func(...args), wait);
  };
}

/**
 * Slugify string
 */
export function slugify(str: string): string {
  return str
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, "")
    .replace(/[\s_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}
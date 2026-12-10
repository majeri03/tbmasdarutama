/**
 * Format Rupiah & tanggal Indonesia — SATU sumber kebenaran (C-017).
 *
 * FIX AUDIT (9 Des 2026, LOG-506): sebelumnya ada 4 varian —
 * - `src/lib/utils.ts` formatCurrency: Intl `Rp\u00A078.000` (NBSP),
 * - `src/lib/utils/pdf-helpers.ts`: duplikat Intl tanpa maximumFractionDigits,
 * - `src/lib/bot-invoice.ts` formatRupiah: `"Rp " + toLocaleString` (spasi biasa),
 * - `src/lib/invoicePdfGenerator.ts`: `"Rp ${...toLocaleString('id-ID')}"`.
 * Angka yang sama tampil beda di web vs invoice bot/PDF, dan tanggal
 * memakai zona lokal runtime di sebagian jalur (bisa beda hari untuk
 * transaksi 00:00–07:59 WITA).
 *
 * Kanon sekarang:
 * - Rupiah: `"Rp 78.000"` (spasi biasa, tanpa desimal) — format yang
 *   dipakai bot/PDF dan sebagian besar template web.
 * - Tanggal: zona WITA (Asia/Makassar) selalu.
 * Semua modul lama mendelegasikan ke sini (API-nya dipertahankan).
 */

export function formatRupiah(amount: number | { toString(): string }): string {
  const n = typeof amount === "number" ? amount : Number(amount?.toString?.() ?? NaN);
  const v = Number.isFinite(n) ? Math.round(n) : 0;
  return "Rp " + v.toLocaleString("id-ID");
}

/** "10 Desember 2026" (WITA). Tanggal invalid -> "-". */
export function formatTanggalWita(date: Date | string): string {
  const d = typeof date === "string" ? new Date(date) : date;
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) return "-";
  return d.toLocaleDateString("id-ID", {
    timeZone: "Asia/Makassar",
    day: "2-digit",
    month: "long",
    year: "numeric",
  });
}

/** "10 Des 2026, 14:32" (WITA). Tanggal invalid -> "-". */
export function formatTanggalJamWita(date: Date | string): string {
  const d = typeof date === "string" ? new Date(date) : date;
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) return "-";
  return d.toLocaleDateString("id-ID", {
    timeZone: "Asia/Makassar",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** "10/12/2026" (WITA). Tanggal invalid -> "-". */
export function formatTanggalSingkatWita(date: Date | string): string {
  const d = typeof date === "string" ? new Date(date) : date;
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) return "-";
  return d.toLocaleDateString("id-ID", {
    timeZone: "Asia/Makassar",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

/** "10/12/2026 14:32" (WITA) — format struk. Tanggal invalid -> "-". */
export function formatTanggalJamSingkatWita(date: Date | string): string {
  const d = typeof date === "string" ? new Date(date) : date;
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) return "-";
  const parts = new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Makassar",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(d);
  const get = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((p) => p.type === type)?.value ?? "";
  return `${get("day")}/${get("month")}/${get("year")} ${get("hour")}:${get("minute")}`;
}

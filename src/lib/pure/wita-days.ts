/**
 * Hitung-hitungan hari kalender WITA (UTC+8, tanpa DST) — MURNI, tanpa
 * import Prisma/Next, supaya bisa diuji Vitest.
 *
 * FIX AUDIT (9 Des 2026, LOG-403): SATU definisi "jatuh tempo" untuk
 * semua jalur. Sebelumnya tiga definisi berbeda dipakai tiga jalur:
 * - push: instan `dueDate < now` (jam pembuatan + 30 hari),
 * - flip OVERDUE: tengah malam zona server (UTC di Vercel),
 * - email: hari kalender WITA.
 * Akibatnya utang yang sama bisa "jatuh tempo hari ini" di email tapi
 * baru di-push besok, tergantung jam berapa utang itu dibuat.
 *
 * Aturan tunggal sekarang: utang jatuh tempo pada tanggal X (kalender
 * WITA) dianggap lewat jatuh tempo mulai tanggal X itu sendiri
 * (daysOverdue = 0 pada hari X). Batasnya adalah AWAL hari WITA
 * BERIKUTNYA: `dueDate < witaTomorrowStartUtc(now)`.
 *
 * Semua dueDate baru juga dinormalisasi ke awal hari WITA
 * (creditDueDate) supaya jam pembuatan tidak lagi memengaruhi hari
 * jatuh tempo.
 */

export const WITA_OFFSET_MS = 8 * 60 * 60 * 1000;

/** Nomor hari kalender (WITA) dari sebuah DateTime. */
export function witaDayNumber(d: Date): number {
  const w = new Date(d.getTime() + WITA_OFFSET_MS);
  return Date.UTC(w.getUTCFullYear(), w.getUTCMonth(), w.getUTCDate()) / 86400000;
}

/** Awal hari kalender WITA yang memuat `d`, sebagai instans UTC. */
export function witaDayStartUtc(d: Date): Date {
  const w = new Date(d.getTime() + WITA_OFFSET_MS);
  return new Date(
    Date.UTC(w.getUTCFullYear(), w.getUTCMonth(), w.getUTCDate()) - WITA_OFFSET_MS
  );
}

/** Awal hari kalender WITA BERIKUTNYA setelah hari yang memuat `d`. */
export function witaTomorrowStartUtc(d: Date): Date {
  return new Date(witaDayStartUtc(d).getTime() + 24 * 60 * 60 * 1000);
}

/**
 * Akhir hari kalender WITA yang memuat `d` (23:59:59.999 WITA).
 * Dipakai filter "sampai tanggal X" (LOG-502/503/504): `lte` harus
 * akhir hari, bukan tengah malam — kalau tidak, hampir seluruh hari X
 * hilang dari hasil.
 */
export function witaDayEndUtc(d: Date): Date {
  return new Date(witaTomorrowStartUtc(d).getTime() - 1);
}

/**
 * Tanggal jatuh tempo untuk utang baru: `days` hari setelah `from`,
 * dinormalisasi ke awal hari WITA (00:00 WITA). Dipakai saat membuat
 * piutang pelanggan (penjualan kredit) dan utang supplier (PO).
 */
export function creditDueDate(from: Date = new Date(), days = 30): Date {
  return witaDayStartUtc(new Date(from.getTime() + days * 24 * 60 * 60 * 1000));
}

/** Label tanggal WITA "10 Desember 2026" (LOG-404: jangan pakai zona server). */
export function witaDateLabel(d: Date): string {
  return d.toLocaleDateString("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Makassar",
  });
}

/** Rentang [awal, akhir) tahun kalender WITA sebagai instans UTC. */
export function witaYearRangeUtc(year: number): { start: Date; end: Date } {
  return {
    start: new Date(Date.UTC(year, 0, 1) - WITA_OFFSET_MS),
    end: new Date(Date.UTC(year + 1, 0, 1) - WITA_OFFSET_MS),
  };
}

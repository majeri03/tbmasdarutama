/**
 * Rentang tanggal & paginasi laporan MURNI (round 2, P1 + WEB-PERF-01).
 * Tanpa rentang tanggal, laporan dulu memuat SELURUH tabel
 * (findMany tanpa take). Sekarang: bila pemanggil tidak memberi
 * rentang, default 90 hari terakhir; bila memberi, pakai itu.
 * Paginasi dibatasi supaya satu request tidak memuat ribuan baris.
 */

export const REPORT_DEFAULT_RANGE_DAYS = 90;
export const REPORT_DEFAULT_PAGE_SIZE = 50;
export const REPORT_MAX_PAGE_SIZE = 200;

export type ReportDateRange = { dateFrom: Date; dateTo: Date };

/**
 * Selesaikan rentang tanggal laporan. `now` bisa di-inject (test).
 * - dateFrom & dateTo keduanya ada -> pakai keduanya.
 * - Hanya satu yang ada -> yang satunya diisi dari ujung yang ada
 *   (dateFrom = dateTo - 90 hari; dateTo = sekarang).
 * - Tidak ada -> 90 hari terakhir sampai sekarang.
 * Rentang terbalik (from > to) ditukar supaya tetap valid.
 */
export function resolveReportDateRange(args: {
  dateFrom?: Date | null;
  dateTo?: Date | null;
  now?: Date;
}): ReportDateRange {
  const now = args.now ?? new Date();
  const rangeMs = REPORT_DEFAULT_RANGE_DAYS * 24 * 60 * 60 * 1000;
  let dateFrom = args.dateFrom ?? null;
  let dateTo = args.dateTo ?? null;
  if (!dateFrom && !dateTo) {
    dateTo = now;
    dateFrom = new Date(now.getTime() - rangeMs);
  } else if (dateFrom && !dateTo) {
    dateTo = now;
  } else if (!dateFrom && dateTo) {
    dateFrom = new Date(dateTo.getTime() - rangeMs);
  }
  if (dateFrom!.getTime() > dateTo!.getTime()) {
    const tmp = dateFrom;
    dateFrom = dateTo;
    dateTo = tmp;
  }
  return { dateFrom: dateFrom!, dateTo: dateTo! };
}

/** Normalisasi paginasi: page >= 1, pageSize dibatasi 1..200 (default 50). */
export function resolvePagination(args: {
  page?: number | null;
  pageSize?: number | null;
}): { page: number; pageSize: number; skip: number; take: number } {
  const page = Math.max(1, Math.floor(args.page ?? 1) || 1);
  const rawSize = Math.floor(args.pageSize ?? REPORT_DEFAULT_PAGE_SIZE) || REPORT_DEFAULT_PAGE_SIZE;
  const pageSize = Math.min(
    REPORT_MAX_PAGE_SIZE,
    Math.max(1, rawSize)
  );
  return { page, pageSize, skip: (page - 1) * pageSize, take: pageSize };
}

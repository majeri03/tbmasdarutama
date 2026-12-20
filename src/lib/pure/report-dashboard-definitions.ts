/**
 * Definisi angka laporan & dashboard — MURNI, tanpa import Prisma/Next,
 * supaya satu definisi dipakai laporan, dashboard web, dan dashboard
 * mobile, dan bisa diuji Vitest.
 *
 * OMZET: hanya penjualan COMPLETED.
 * Bukti dari kode pembuatan penjualan (sale.actions.ts / pos.actions.ts):
 * penjualan kredit yang belum dibayar penuh berstatus PENDING, penjualan
 * tunai/lunas berstatus COMPLETED. RETURN = barang kembali, CANCELLED =
 * batal. Dashboard web, dashboard mobile, dan ringkasan harian bot sudah
 * lama menghitung COMPLETED saja; laporan penjualan/keuangan dulu hanya
 * mengeluarkan CANCELLED sehingga RETURN + PENDING ikut omzet dan angka
 * laporan tidak pernah cocok dengan dashboard.
 *
 * PIUTANG AKTIF: UNPAID + PARTIAL + OVERDUE (sisa belum lunas). OVERDUE
 * bukan piutang yang hilang — status itu hanya tanda lewat jatuh tempo,
 * jadi kartu piutang wajib tetap menghitungnya.
 *
 * JATUH TEMPO (overdue): definisi yang sama dengan cron flip OVERDUE dan
 * hitungan notifikasi — piutang aktif, sisa > 0, dan dueDate sebelum awal
 * hari WITA berikutnya (jatuh tempo hari ini sudah terhitung). Bukan
 * "lewat 14 hari" dan bukan hanya status yang sudah ter-flip cron.
 */

import {
  WITA_OFFSET_MS,
  witaDayStartUtc,
  witaTomorrowStartUtc,
} from "./wita-days";

export const SALE_STATUSES = [
  "PENDING",
  "COMPLETED",
  "CANCELLED",
  "RETURN",
] as const;
export type SaleStatusName = (typeof SALE_STATUSES)[number];

/** Status penjualan yang masuk omzet: hanya yang selesai/lunas. */
export const OMZET_SALE_STATUSES: SaleStatusName[] = ["COMPLETED"];

export function isSaleStatusName(value: string): value is SaleStatusName {
  return (SALE_STATUSES as readonly string[]).includes(value);
}

export function isOmzetSaleStatus(status: string): boolean {
  return (OMZET_SALE_STATUSES as readonly string[]).includes(status);
}

export const DEBT_STATUSES = ["UNPAID", "PARTIAL", "PAID", "OVERDUE"] as const;
export type DebtStatusName = (typeof DEBT_STATUSES)[number];

/** Status piutang yang masih aktif (belum lunas), termasuk OVERDUE. */
export const ACTIVE_DEBT_STATUSES: DebtStatusName[] = [
  "UNPAID",
  "PARTIAL",
  "OVERDUE",
];

export function isActiveDebtStatus(status: string): boolean {
  return (ACTIVE_DEBT_STATUSES as readonly string[]).includes(status);
}

/** Batas dueDate jatuh tempo: sebelum awal hari WITA berikutnya. */
export function overdueDueDateCutoff(now: Date = new Date()): Date {
  return witaTomorrowStartUtc(now);
}

export function isOverdueDebt(
  debt: { status: string; dueDate: Date; remainingDebt?: number },
  now: Date = new Date()
): boolean {
  if (!isActiveDebtStatus(debt.status)) return false;
  if (debt.remainingDebt !== undefined && !(debt.remainingDebt > 0)) {
    return false;
  }
  return debt.dueDate.getTime() < overdueDueDateCutoff(now).getTime();
}

/** Jendela hari ini kalender WITA: [awal hari ini, awal besok) instans UTC. */
export function witaTodayWindow(now: Date = new Date()): {
  start: Date;
  end: Date;
} {
  return { start: witaDayStartUtc(now), end: witaTomorrowStartUtc(now) };
}

/**
 * Jendela `days` hari kalender WITA terakhir termasuk hari ini:
 * [awal hari (days-1) hari lalu, awal besok). Dipakai kartu dashboard
 * "30 hari" supaya batasnya hari kalender WITA, sama seperti laporan.
 */
export function witaLastDaysWindow(
  days: number,
  now: Date = new Date()
): { start: Date; end: Date } {
  const end = witaTomorrowStartUtc(now);
  const start = new Date(end.getTime() - days * 24 * 60 * 60 * 1000);
  return { start, end };
}

/** Awal bulan kalender WITA yang memuat `now`, sebagai instans UTC. */
export function witaMonthStartUtc(now: Date = new Date()): Date {
  const w = new Date(now.getTime() + WITA_OFFSET_MS);
  return new Date(
    Date.UTC(w.getUTCFullYear(), w.getUTCMonth(), 1) - WITA_OFFSET_MS
  );
}

/** Kunci hari kalender WITA "yyyy-MM-dd" dari sebuah instans. */
export function witaDayKey(d: Date): string {
  const w = new Date(d.getTime() + WITA_OFFSET_MS);
  const y = w.getUTCFullYear();
  const m = String(w.getUTCMonth() + 1).padStart(2, "0");
  const day = String(w.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/**
 * Grafik penjualan harian WITA: jumlahkan grandTotal per hari kalender
 * WITA untuk `days` hari terakhir termasuk hari ini; hari tanpa
 * penjualan tetap tampil Rp0. Penjualan 00:30 WITA masuk hari WITA-nya
 * sendiri, bukan hari UTC sebelumnya.
 */
export function bucketSalesByWitaDay(
  rows: Array<{ saleDate: Date; grandTotal: number }>,
  days: number,
  now: Date = new Date()
): Array<{ date: string; total: number }> {
  const totals = new Map<string, number>();
  for (const row of rows) {
    const key = witaDayKey(row.saleDate);
    totals.set(key, (totals.get(key) ?? 0) + Number(row.grandTotal || 0));
  }
  const chart: Array<{ date: string; total: number }> = [];
  for (let i = days - 1; i >= 0; i--) {
    const key = witaDayKey(new Date(now.getTime() - i * 24 * 60 * 60 * 1000));
    chart.push({ date: key, total: totals.get(key) ?? 0 });
  }
  return chart;
}

export type ReportPaginationInfo = {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

/**
 * Rentang baris yang sedang ditampilkan laporan. `isPartial` = daftar
 * yang tampil/tercetak/terunduh BUKAN seluruh baris — tampilan wajib
 * memberi peringatan jelas, tidak boleh terpotong diam-diam.
 */
export function reportRowsRange(args: {
  page: number;
  pageSize: number;
  shown: number;
  total: number;
}): { from: number; to: number; total: number; isPartial: boolean } {
  const total = Math.max(0, Math.floor(args.total) || 0);
  const shown = Math.max(0, Math.floor(args.shown) || 0);
  if (total === 0 || shown === 0) {
    return { from: 0, to: 0, total, isPartial: shown < total };
  }
  const from = Math.min(total, (Math.max(1, args.page) - 1) * args.pageSize + 1);
  const to = Math.min(total, from + shown - 1);
  return { from, to, total, isPartial: shown < total };
}

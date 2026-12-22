import { NextResponse } from "next/server";
import { getAuthenticatedUser, forbiddenResponse } from "@/lib/utils/api";
import { hasPermission } from "@/lib/utils/role";
import { db } from "@/lib/db";
import {
  ACTIVE_DEBT_STATUSES,
  OMZET_SALE_STATUSES,
  overdueDueDateCutoff,
  witaTodayWindow,
} from "@/lib/pure/report-dashboard-definitions";

/**
 * GET /api/mobile/dashboard
 * Mengembalikan ringkasan satu-request untuk halaman Beranda Flutter
 * Tidak membutuhkan param apapun — berdasarkan hari ini
 *
 * PENTEST FIX (22 Nov 2026, H8): dulu tanpa cek role — KASIR mana pun
 * mendapat omzet harian, total piutang & piutang jatuh tempo seluruh
 * toko. Sekarang ADMIN+ saja (VIEW_DASHBOARD). KASIR yang memanggil
 * endpoint ini mendapat 403.
 */
export async function GET() {
  const session = await getAuthenticatedUser();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!hasPermission(session, "VIEW_DASHBOARD")) {
    return forbiddenResponse("Hanya admin yang bisa melihat ringkasan toko.");
  }

  // "Hari ini" = hari kalender WITA, sama seperti laporan/dashboard
  // web. Dulu batas hari zona server (UTC di Vercel), sehingga
  // penjualan 00:00-08:00 WITA terhitung hari sebelumnya.
  const now = new Date();
  const { start: todayStart, end: todayEnd } = witaTodayWindow(now);

  const [
    debtSummary,
    todaySales,
    deliverySummary,
  ] = await Promise.all([
    // Piutang pelanggan aktif
    db.customerDebt.aggregate({
      _sum: { remainingDebt: true },
      _count: { id: true },
      where: { status: { in: ACTIVE_DEBT_STATUSES } },
    }),

    // Omzet hari ini: penjualan COMPLETED, tanggal transaksi
    // (saleDate) hari WITA ini, jumlah grandTotal (sudah bersih
    // diskon/pajak) — definisi yang sama dengan laporan. Dulu
    // menjumlah totalAmount (sebelum diskon) dari createdAt.
    db.sale.aggregate({
      _sum: { grandTotal: true },
      _count: { id: true },
      where: {
        saleDate: { gte: todayStart, lt: todayEnd },
        status: { in: OMZET_SALE_STATUSES },
      },
    }),

    // Pengiriman hari ini
    db.deliveryOrder.groupBy({
      by: ["status"],
      _count: { id: true },
      where: {
        deliveryDate: { gte: todayStart, lt: todayEnd },
      },
    }),
  ]);

  // Piutang jatuh tempo: definisi yang sama dengan cron flip OVERDUE
  // dan hitungan notifikasi — piutang aktif (UNPAID/PARTIAL/OVERDUE),
  // sisa > 0, dueDate sebelum awal hari WITA berikutnya. Dulu definisi
  // terbalik: hanya UNPAID/PARTIAL yang lewat 14 hari, sehingga
  // piutang yang statusnya sudah OVERDUE justru hilang dari angka ini.
  const overdue = await db.customerDebt.aggregate({
    _sum: { remainingDebt: true },
    _count: { id: true },
    where: {
      status: { in: ACTIVE_DEBT_STATUSES },
      remainingDebt: { gt: 0 },
      dueDate: { lt: overdueDueDateCutoff(now) },
    },
  });

  const deliveryMap: Record<string, number> = {};
  for (const row of deliverySummary) {
    deliveryMap[row.status] = row._count.id;
  }

  return NextResponse.json({
    success: true,
    data: {
      totalDebt:       Number(debtSummary._sum?.remainingDebt ?? 0),
      todayIncome:     Number(todaySales._sum?.grandTotal ?? 0),
      todayOrders:     todaySales._count?.id ?? 0,
      overdueDebt:     Number(overdue._sum?.remainingDebt ?? 0),
      overdueCount:    overdue._count?.id ?? 0,
      deliveryCount:   Object.values(deliveryMap).reduce((a, b) => a + b, 0),
      deliveryDone:    deliveryMap["DELIVERED"] ?? 0,
      deliveryProcess: deliveryMap["PENDING"] ?? 0,
    },
  });
}

"use server";

import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { requirePermission } from "../utils/role";
import {
  ACTIVE_DEBT_STATUSES,
  OMZET_SALE_STATUSES,
  bucketSalesByWitaDay,
  witaLastDaysWindow,
  witaMonthStartUtc,
} from "@/lib/pure/report-dashboard-definitions";

export async function getDashboardStats() {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false, error: "Unauthorized" };
    }
    requirePermission(session, "VIEW_DASHBOARD_STATS");
    const now = new Date();
    // Definisi angka yang sama dengan laporan (lihat
    // pure/report-dashboard-definitions.ts): omzet hanya COMPLETED,
    // tanggal transaksi = saleDate, batas hari/bulan = kalender WITA.
    const startMonth = witaMonthStartUtc(now);
    const last30 = witaLastDaysWindow(30, now);
    const previous30 = {
      start: new Date(last30.start.getTime() - 30 * 24 * 60 * 60 * 1000),
      end: last30.start,
    };
    const last7 = witaLastDaysWindow(7, now);

    // Parallel queries untuk performa
    const [
      totalSales,
      lastMonthSales,
      totalProducts,
      lastMonthProducts,
      totalCustomers,
      lastMonthCustomers,
      totalDebt,
      lastMonthDebt,
      salesChart,
      lowStockProducts,
    ] = await Promise.all([
      // Total Penjualan (30 hari kalender WITA terakhir, termasuk
      // hari ini) — saleDate, bukan createdAt, supaya cocok dengan
      // Laporan Penjualan untuk periode yang sama.
      prisma.sale.aggregate({
        where: {
          status: { in: OMZET_SALE_STATUSES },
          saleDate: { gte: last30.start, lt: last30.end },
        },
        _sum: { grandTotal: true },
      }),

      // Penjualan 30 hari sebelumnya (untuk growth %)
      prisma.sale.aggregate({
        where: {
          status: { in: OMZET_SALE_STATUSES },
          saleDate: { gte: previous30.start, lt: previous30.end },
        },
        _sum: { grandTotal: true },
      }),

      // Total Produk
      prisma.product.count({
        where: { isActive: true, deletedAt: null },
      }),

      // Produk bulan lalu
      prisma.product.count({
        where: {
          isActive: true,
          deletedAt: null,
          createdAt: { lt: startMonth },
        },
      }),

      // Total Customer
      prisma.customer.count({
        where: { isActive: true },
      }),

      // Customer bulan lalu
      prisma.customer.count({
        where: {
          isActive: true,
          createdAt: { lt: startMonth },
        },
      }),

      // Total piutang customer aktif — OVERDUE ikut dihitung. Dulu
      // hanya UNPAID+PARTIAL, sehingga kartu piutang turun sendiri
      // begitu cron mengubah status jadi OVERDUE padahal uangnya
      // belum dibayar.
      prisma.customerDebt.aggregate({
        where: {
          status: { in: ACTIVE_DEBT_STATUSES },
        },
        _sum: { remainingDebt: true },
      }),

      // Piutang lama (dibuat sebelum awal bulan WITA ini), definisi
      // status yang sama, untuk perubahan %.
      prisma.customerDebt.aggregate({
        where: {
          status: { in: ACTIVE_DEBT_STATUSES },
          createdAt: { lt: startMonth },
        },
        _sum: { remainingDebt: true },
      }),

      // Grafik 7 hari: ambil barisnya lalu kelompokkan per hari
      // kalender WITA di bucketSalesByWitaDay. Dulu DATE("saleDate")
      // memakai zona DB/server (UTC), sehingga penjualan 00:00-08:00
      // WITA masuk batang hari sebelumnya.
      prisma.sale.findMany({
        where: {
          status: { in: OMZET_SALE_STATUSES },
          saleDate: { gte: last7.start, lt: last7.end },
        },
        select: { saleDate: true, grandTotal: true },
      }),

      // FIX: Low stock products - Gunakan nama tabel yang benar: "products"
      prisma.$queryRaw<
        Array<{
          id: string;
          name: string;
          currentStock: number;
          minStock: number;
          unit: string;
        }>
      >`
        SELECT 
          p.id,
          p.name,
          p."currentStock",
          p."minStock",
          COALESCE(u.name, 'Pcs') as unit
        FROM products p
        LEFT JOIN product_units pu ON p.id = pu."productId" AND pu."isPrimary" = true
        LEFT JOIN units u ON pu."unitId" = u.id
        WHERE p."isActive" = true
          AND p."deletedAt" IS NULL
          AND p."currentStock" <= p."minStock"
        ORDER BY p."currentStock" ASC
        LIMIT 5
      `,
    ]);

    // Calculate growth percentages
    const salesGrowth = calculateGrowth(
      Number(totalSales._sum.grandTotal || 0),
      Number(lastMonthSales._sum.grandTotal || 0)
    );

    const productGrowth = calculateGrowth(totalProducts, lastMonthProducts);

    const customerGrowth = calculateGrowth(totalCustomers, lastMonthCustomers);

    const debtChange = calculateGrowth(
      Number(totalDebt._sum.remainingDebt || 0),
      Number(lastMonthDebt._sum.remainingDebt || 0)
    );

    // Hari tanpa penjualan tetap tampil Rp0 (bucketSalesByWitaDay).
    const chart = bucketSalesByWitaDay(
      salesChart.map((sale: { saleDate: Date; grandTotal: unknown }) => ({
        saleDate: sale.saleDate,
        grandTotal: Number(sale.grandTotal),
      })),
      7,
      now
    );

    return {
      success: true,
      data: {
        sales: {
          total: Number(totalSales._sum.grandTotal || 0),
          growth: salesGrowth,
        },
        products: {
          total: totalProducts,
          growth: productGrowth,
          newThisMonth: totalProducts - lastMonthProducts,
        },
        customers: {
          total: totalCustomers,
          growth: customerGrowth,
          newThisMonth: totalCustomers - lastMonthCustomers,
        },
        debt: {
          total: Number(totalDebt._sum.remainingDebt || 0),
          change: debtChange,
        },
        chart,
        lowStock: lowStockProducts.map((p) => ({
          id: p.id,
          name: p.name,
          stock: p.currentStock,
          minStock: p.minStock,
          unit: p.unit,
        })),
      },
    };
  } catch (error) {
    console.error("Dashboard stats error:", error);
    return {
      success: false,
      error: "Gagal mengambil data dashboard",
    };
  }
}

// null = pertumbuhan tidak terdefinisi (bulan lalu 0, bulan ini > 0).
// Jangan kembalikan placeholder 100% — dashboard menampilkannya sebagai "—".
function calculateGrowth(current: number, previous: number): number | null {
  if (previous === 0) return current > 0 ? null : 0;
  return Number((((current - previous) / previous) * 100).toFixed(1));
}
"use server";

import { getCurrentUser } from "@/lib/auth";
import prisma from "@/lib/prisma";
import bcrypt from "bcryptjs";
import { revalidatePath } from "next/cache";
import {
  deleteR2FilesByKeys,
  extractTagKeys,
} from "@/lib/utils/r2-tracking";
import { extractR2Filename } from "@/lib/utils/storage";
import { witaYearRangeUtc } from "@/lib/pure/wita-days";

// FIX (22 Nov 2026, R2): hapus massal dulu menciptakan ratusan file yatim
// sekaligus (deleteMany tanpa sentuh R2). Kumpulkan SEMUA key R2 milik data
// transaksional SEBELUM transaksi hapus jalan, lalu hapus dari R2 setelah
// transaksi berhasil.
async function collectTransactionalR2Keys(): Promise<string[]> {
  const [sales, dos, photos, payments] = await Promise.all([
    prisma.sale.findMany({ select: { notes: true } }),
    prisma.deliveryOrder.findMany({ select: { proofImage: true, notes: true } }),
    prisma.deliveryPhoto.findMany({ select: { filename: true, url: true } }),
    prisma.debtPayment.findMany({ select: { notes: true } }),
  ]);
  const keys: string[] = [];
  for (const s of sales) keys.push(...extractTagKeys(s.notes, ["BUKTI_TF"]));
  for (const d of dos) {
    const pk = extractR2Filename(d.proofImage);
    if (pk) keys.push(pk);
    keys.push(...extractTagKeys(d.notes, ["BUKTI_KIRIM", "FOTO_LOKASI"]));
  }
  for (const p of photos) {
    const k = extractR2Filename(p.filename || p.url);
    if (k) keys.push(k);
  }
  for (const p of payments) keys.push(...extractTagKeys(p.notes, ["BUKTI_TF"]));
  return Array.from(new Set(keys));
}

// Helper: verify current user password
async function verifyCurrentUserPassword(password: string) {
  const currentUser = await getCurrentUser();
  if (!currentUser?.id) throw new Error("Sesi tidak valid. Silakan login ulang.");

  const user = await prisma.user.findUnique({
    where: { id: currentUser.id },
    select: { password: true, role: true },
  });

  if (!user) throw new Error("User tidak ditemukan.");
  // Operasi hapus massal tidak bisa dibatalkan, jadi hanya Super Admin.
  // Admin operasional tidak boleh menghapus seluruh riwayat toko.
  if (user.role !== "SUPER_ADMIN") {
    throw new Error("Akses ditolak. Hanya Super Admin yang dapat melakukan operasi ini.");
  }

  const valid = await bcrypt.compare(password, user.password);
  if (!valid) throw new Error("Password salah. Operasi dibatalkan.");

  return user;
}

// GET STATISTICS: how much data is currently stored
export async function getDataStatistics(tahun?: number) {
  try {
    const currentUser = await getCurrentUser();
    if (!currentUser?.id || currentUser.role !== "SUPER_ADMIN") {
      return { success: false, error: "Unauthorized" };
    }

    // Dengan tahun: hitung hanya data yang dibuat pada tahun kalender
    // WITA itu, supaya pilihan tahun di layar menunjukkan jumlah yang
    // sebenarnya akan terpengaruh tutup buku.
    const range = tahun ? witaYearRangeUtc(tahun) : null;
    const where = range
      ? { createdAt: { gte: range.start, lt: range.end } }
      : undefined;

    const [
      sales,
      purchases,
      deliveryOrders,
      customerDebts,
      supplierDebts,
      stockMovements,
      cashMovements,
    ] = await Promise.all([
      prisma.sale.count({ where }),
      prisma.purchase.count({ where }),
      prisma.deliveryOrder.count({ where }),
      prisma.customerDebt.count({ where }),
      prisma.supplierDebt.count({ where }),
      prisma.stockMovement.count({ where }),
      prisma.cashMovement.count({ where }),
    ]);

    return {
      success: true,
      data: {
        sales,
        purchases,
        deliveryOrders,
        customerDebts,
        supplierDebts,
        stockMovements,
        cashMovements,
        total: sales + purchases + deliveryOrders + customerDebts + supplierDebts + stockMovements + cashMovements,
      },
    };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : "Gagal mengambil statistik" };
  }
}

// HAPUS TRANSAKSI: Delete only SALES data
// Stok produk tidak direset — hanya data penjualan & turunannya dihapus
// FIX AUDIT (9 Des 2026, LOG-701): tipe hasil eksplisit — spread
// kondisional `warning` melebarkan `success: true` jadi `boolean`,
// pemanggil tidak bisa mempersempit untuk membaca message/detail.
export type DataManagementResult = {
  success: boolean;
  message?: string;
  detail?: unknown;
  error?: string;
  r2Deleted?: number;
  r2Failed?: number;
  warning?: string;
};

export async function hapusSemuaTransaksiPenjualan(
  password: string
): Promise<DataManagementResult> {
  try {
    await verifyCurrentUserPassword(password);

    // Kumpulkan key R2 dulu — setelah deleteMany, jejak URL-nya hilang.
    const r2Keys = await collectTransactionalR2Keys();

    const result = await prisma.$transaction(async (tx) => {
      const debtPayments   = await tx.debtPayment.deleteMany();
      const customerDebts  = await tx.customerDebt.deleteMany();
      const deliveryItems  = await tx.deliveryItem.deleteMany();
      const deliveryOrders = await tx.deliveryOrder.deleteMany();
      const saleItems      = await tx.saleItem.deleteMany();
      const sales          = await tx.sale.deleteMany();
      // Bersihkan semua riwayat gerak stok (tidak relevan jika data penjualan sudah dihapus)
      const stockMovements = await tx.stockMovement.deleteMany();

      return {
        debtPayments: debtPayments.count,
        customerDebts: customerDebts.count,
        deliveryOrders: deliveryOrders.count,
        saleItems: saleItems.count,
        sales: sales.count,
        stockMovements: stockMovements.count,
      };
    });

    // FIX AUDIT (9 Des 2026, LOG-701): hapus R2 DITUNGGU dan hasilnya
    // dilaporkan jujur — dulu fire-and-forget (void + catch warn), jadi
    // pengguna menerima "berhasil" padahal bukti transfer/foto DO bisa
    // gagal terhapus dan tetap tersimpan di R2.
    let r2Deleted = 0;
    let r2Failed = 0;
    if (r2Keys.length > 0) {
      try {
        const r2 = await deleteR2FilesByKeys(r2Keys);
        r2Deleted = r2.deleted;
        r2Failed = r2.failed;
      } catch (e) {
        console.warn("[R2_BULK_DELETE_WARN]", e);
        r2Failed = r2Keys.length;
      }
    }

    revalidatePath("/dashboard");
    revalidatePath("/dashboard/sales");
    revalidatePath("/dashboard/customer-debts");
    revalidatePath("/dashboard/delivery-orders");

    return {
      success: true,
      message: `Berhasil menghapus ${result.sales} penjualan, ${result.customerDebts} utang pelanggan, dan ${result.deliveryOrders} surat jalan.`,
      detail: result,
      r2Deleted,
      r2Failed,
      ...(r2Failed > 0
        ? { warning: `${r2Failed} file gagal dihapus dari penyimpanan (R2) — bukti transfer/foto masih tersimpan. Periksa halaman Penyimpanan (status DELETE_FAILED) dan hapus ulang dari sana.` }
        : {}),
    };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : "Operasi gagal" };
  }
}

// TUTUP BUKU TAHUNAN: Wipe ALL transactional data + reset stock to 0
// Ini adalah operasi year-end closing — data master tetap aman
export async function tutupBukuTahunan(
  password: string,
  tahun: number
): Promise<DataManagementResult> {
  try {
    await verifyCurrentUserPassword(password);

    const currentYear = new Date().getFullYear();
    if (tahun !== currentYear && tahun !== currentYear - 1) {
      return {
        success: false,
        error: `Tahun tutup buku tidak valid. Hanya bisa untuk tahun ${currentYear - 1} atau ${currentYear}.`,
      };
    }

    // Tahun harus benar-benar berarti: tutup buku menghapus SEMUA data
    // transaksional dan mereset stok, jadi operasi ini hanya boleh
    // jalan bila seluruh data transaksional memang berasal dari tahun
    // terpilih. Bila ada data tahun lain, tolak dan sebutkan jumlahnya
    // daripada diam-diam menghapus data di luar tahun itu juga.
    const range = witaYearRangeUtc(tahun);
    const outsideWhere = {
      OR: [
        { createdAt: { lt: range.start } },
        { createdAt: { gte: range.end } },
      ],
    };
    const outsideCounts = await Promise.all([
      prisma.sale.count({ where: outsideWhere }),
      prisma.purchase.count({ where: outsideWhere }),
      prisma.deliveryOrder.count({ where: outsideWhere }),
      prisma.customerDebt.count({ where: outsideWhere }),
      prisma.supplierDebt.count({ where: outsideWhere }),
      prisma.stockMovement.count({ where: outsideWhere }),
      prisma.cashMovement.count({ where: outsideWhere }),
    ]);
    const outsideTotal = outsideCounts.reduce((sum: number, n: number) => sum + n, 0);
    if (outsideTotal > 0) {
      return {
        success: false,
        error: `Tutup buku tahun ${tahun} dibatalkan: masih ada ${outsideTotal} data transaksional di luar tahun ${tahun} yang ikut terhapus bila dilanjutkan. Periksa tahun yang dipilih.`,
      };
    }

    // Kumpulkan key R2 dulu — setelah deleteMany, jejak URL-nya hilang.
    const r2Keys = await collectTransactionalR2Keys();

    const result = await prisma.$transaction(async (tx) => {
      // Hapus semua data transaksional dalam urutan yang benar (respecting foreign keys)
      const debtPayments   = await tx.debtPayment.deleteMany();
      const customerDebts  = await tx.customerDebt.deleteMany();
      const supplierDebts  = await tx.supplierDebt.deleteMany();
      const deliveryItems  = await tx.deliveryItem.deleteMany();
      const deliveryOrders = await tx.deliveryOrder.deleteMany();
      const saleItems      = await tx.saleItem.deleteMany();
      const sales          = await tx.sale.deleteMany();
      const purchaseItems  = await tx.purchaseItem.deleteMany();
      const purchases      = await tx.purchase.deleteMany();
      const stockMovements = await tx.stockMovement.deleteMany();
      const cashMovements  = await tx.cashMovement.deleteMany();
      await tx.passwordResetToken.deleteMany();

      // Reset stok semua produk ke 0
      const resetStock = await tx.product.updateMany({ data: { currentStock: 0 } });

      return {
        debtPayments: debtPayments.count,
        customerDebts: customerDebts.count,
        supplierDebts: supplierDebts.count,
        deliveryOrders: deliveryOrders.count,
        saleItems: saleItems.count,
        sales: sales.count,
        purchaseItems: purchaseItems.count,
        purchases: purchases.count,
        stockMovements: stockMovements.count,
        cashMovements: cashMovements.count,
        resetProducts: resetStock.count,
      };
    });

    // FIX AUDIT (9 Des 2026, LOG-701): lihat hapusSemuaTransaksiPenjualan
    // di atas — hapus R2 ditunggu + gagal dilaporkan, bukan fire-and-forget.
    let r2Deleted = 0;
    let r2Failed = 0;
    if (r2Keys.length > 0) {
      try {
        const r2 = await deleteR2FilesByKeys(r2Keys);
        r2Deleted = r2.deleted;
        r2Failed = r2.failed;
      } catch (e) {
        console.warn("[R2_BULK_DELETE_WARN]", e);
        r2Failed = r2Keys.length;
      }
    }

    revalidatePath("/dashboard");
    revalidatePath("/dashboard/sales");
    revalidatePath("/dashboard/purchases");
    revalidatePath("/dashboard/products");
    revalidatePath("/dashboard/stocks");
    revalidatePath("/dashboard/customer-debts");
    revalidatePath("/dashboard/supplier-debts");
    revalidatePath("/dashboard/delivery-orders");

    return {
      success: true,
      message: `Tutup buku tahun ${tahun} berhasil! Semua data transaksi telah dihapus dan stok ${result.resetProducts} produk direset ke 0.`,
      detail: result,
      r2Deleted,
      r2Failed,
      ...(r2Failed > 0
        ? { warning: `${r2Failed} file gagal dihapus dari penyimpanan (R2) — data yang dikira sudah dimusnahkan saat tutup buku ternyata masih tersimpan. Periksa halaman Penyimpanan (status DELETE_FAILED) dan hapus ulang dari sana.` }
        : {}),
    };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : "Operasi tutup buku gagal" };
  }
}

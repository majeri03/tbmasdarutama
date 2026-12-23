"use server";

import { resolveActionSession } from "@/lib/utils/api";
import { revalidatePath } from "next/cache";
import prisma from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { DebtStatus, Prisma } from "@prisma/client";
import {
  addSupplierPaymentSchema,
  AddSupplierPaymentInput,
} from "@/lib/validations/supplier-debt.schema";
import { hasPermission, requireMinimumRole, hasMinimumRole, requirePermission, type AuthSession } from "../utils/role";
import { withUniqueRetry, recordDebtPaymentCash } from "@/lib/utils/stock-units";
import {
  debtStatusAfterVoid,
  isVoidedPayment,
  reversalPaymentNumber,
  voidedPaymentNotes,
} from "@/lib/pure/debt-payment-void";
import { witaDayStartUtc, witaDayEndUtc } from "@/lib/pure/wita-days";
import { witaTomorrowStartUtc } from "@/lib/pure/wita-days";

export async function getAllSupplierDebts(filters?: {
  search?: string;
  supplierId?: string;
  status?: DebtStatus;
  dateFrom?: Date;
  dateTo?: Date;
  // FIX (22 Nov 2026): paginasi — sebelumnya seluruh tabel dikembalikan.
  page?: number;
  limit?: number;
}, externalSession?: AuthSession | null) {
  const session = await resolveActionSession(externalSession);
  try {
    // FIX PENTEST (22 Nov 2026, L27): requirePermission dipindah ke DALAM
    // try supaya kegagalan auth tidak lolos sebagai 500 generik.
    requirePermission(session, "VIEW_SUPPLIER_DEBTS");
    const where: Prisma.SupplierDebtWhereInput = {};

    if (filters?.search) {
      where.OR = [
        { debtNumber: { contains: filters.search, mode: "insensitive" } },
        {
          supplier: { name: { contains: filters.search, mode: "insensitive" } },
        },
        {
          purchase: {
            poNumber: { contains: filters.search, mode: "insensitive" },
          },
        },
      ];
    }

    if (filters?.supplierId) {
      where.supplierId = filters.supplierId;
    }

    if (filters?.status) {
      where.status = filters.status;
    }

    if (filters?.dateFrom || filters?.dateTo) {
      where.createdAt = {};
      // FIX AUDIT (9 Des 2026, LOG-502): "sampai tanggal X" memakai
      // batas hari kalender WITA — dateFrom = awal hari, dateTo = akhir
      // hari. Dulu dateTo mentah (tengah malam) mengecualikan hampir
      // seluruh hari X dari daftar.
      if (filters.dateFrom) where.createdAt.gte = witaDayStartUtc(filters.dateFrom);
      if (filters.dateTo) where.createdAt.lte = witaDayEndUtc(filters.dateTo);
    }

    // Default 50 baris terbaru (dashboard web tidak punya pager UI);
    // API bisa minta page/limit eksplisit. Maksimal 100 per halaman.
    const page = Math.max(1, Math.floor(filters?.page ?? 1) || 1);
    const limit = Math.min(100, Math.max(1, Math.floor(filters?.limit ?? 50) || 50));
    const skip = (page - 1) * limit;

    const [debts, total] = await Promise.all([
      prisma.supplierDebt.findMany({
      where,
      include: {
        supplier: {
          select: {
            id: true,
            code: true,
            name: true,
            phone: true,
          },
        },
        purchase: {
          select: {
            id: true,
            poNumber: true,
            purchaseDate: true,
            grandTotal: true,
          },
        },
      },
      orderBy: {
        createdAt: "desc",
      },
      take: limit,
      skip,
    }),
      prisma.supplierDebt.count({ where }),
    ]);

    // FIX OPT-B (23 Nov 2026, N+1): dulu satu query pembayaran PER utang
    // (sampai 100 query per halaman). Sekarang satu query untuk semua
    // utang di halaman ini (supplierDebtId IN ...), lalu dikelompokkan
    // di memori. Hasil sama persis: tiap utang tetap dapat daftar
    // pembayarannya terurut paymentDate desc + _count yang sama.
    const debtIds = debts.map((d) => d.id);
    const allPayments = debtIds.length > 0
      ? await prisma.debtPayment.findMany({
          where: { supplierDebtId: { in: debtIds } },
          include: {
            admin: {
              select: {
                id: true,
                name: true,
              },
            },
          },
          orderBy: {
            paymentDate: "desc",
          },
        })
      : [];
    const paymentsByDebt = new Map<string, typeof allPayments>();
    for (const p of allPayments) {
      const list = paymentsByDebt.get(p.supplierDebtId!);
      if (list) list.push(p);
      else paymentsByDebt.set(p.supplierDebtId!, [p]);
    }
    const debtsWithPayments = debts.map((debt) => {
      const payments = paymentsByDebt.get(debt.id) ?? [];
      return {
        ...debt,
        payments,
        _count: {
          payments: payments.length,
        },
      };
    });

    // Serialize Decimal to number
    const serializedDebts = debtsWithPayments.map((debt) => ({
      ...debt,
      totalDebt: Number(debt.totalDebt),
      paidAmount: Number(debt.paidAmount),
      remainingDebt: Number(debt.remainingDebt),
      purchase: {
        ...debt.purchase,
        grandTotal: Number(debt.purchase.grandTotal),
      },
      payments: debt.payments.map((payment) => ({
        ...payment,
        amount: Number(payment.amount),
      })),
    }));

    return {
      success: true,
      data: serializedDebts,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  } catch (error) {
    console.error("Error fetching supplier debts:", error);
    if (error instanceof Error && error.message.startsWith("Unauthorized")) {
      return { success: false, error: error.message };
    }
    return { success: false, error: "Failed to fetch supplier debts" };
  }
}

export async function getSupplierDebtStatistics() {
  const session = await auth();
  try {
    // FIX PENTEST (22 Nov 2026, L27): requirePermission dipindah ke DALAM
    // try supaya kegagalan auth tidak lolos sebagai 500 generik.
    requirePermission(session, "VIEW_SUPPLIER_DEBTS");
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const firstDayOfMonth = new Date(today.getFullYear(), today.getMonth(), 1);
    // FIX (25 Nov 2026, batch 8 item 225): sama seperti kartu piutang —
    // filter "Bulan Ini" sebelumnya tanpa batas atas, jadi pembayaran
    // bertanggal bulan depan ikut terhitung di bulan ini. Sekarang
    // dibatasi ke bulan berjalan saja.
    const firstDayOfNextMonth = new Date(today.getFullYear(), today.getMonth() + 1, 1);

    const [activeDebts, overdueCount, paidThisMonth, totalActive] =
      await Promise.all([
        prisma.supplierDebt.count({
          where: {
            status: { in: [DebtStatus.UNPAID, DebtStatus.PARTIAL] },
          },
        }),
        prisma.supplierDebt.count({
          where: {
            status: DebtStatus.OVERDUE,
          },
        }),
        prisma.debtPayment.aggregate({
          _sum: { amount: true },
          where: {
            supplierDebtId: { not: null },
            paymentDate: { gte: firstDayOfMonth, lt: firstDayOfNextMonth },
          },
        }),
        prisma.supplierDebt.aggregate({
          _sum: { remainingDebt: true },
          where: {
            status: {
              in: [DebtStatus.UNPAID, DebtStatus.PARTIAL, DebtStatus.OVERDUE],
            },
          },
        }),
      ]);

    return {
      success: true,
      data: {
        activeDebts,
        overdueCount,
        paidThisMonth: Number(paidThisMonth._sum.amount || 0),
        totalActive: Number(totalActive._sum.remainingDebt || 0),
      },
    };
  } catch (error) {
    console.error("Error fetching supplier debt statistics:", error);
    if (error instanceof Error && error.message.startsWith("Unauthorized")) {
      return { success: false, error: error.message };
    }
    return { success: false, error: "Failed to fetch statistics" };
  }
}

export async function getSupplierDebtById(id: string, externalSession?: AuthSession | null) {
  const session = await resolveActionSession(externalSession);
  try {
    // FIX PENTEST (22 Nov 2026, L27): requirePermission dipindah ke DALAM
    // try supaya kegagalan auth tidak lolos sebagai 500 generik.
    requirePermission(session, "VIEW_SUPPLIER_DEBTS");
    const debt = await prisma.supplierDebt.findUnique({
      where: { id },
      include: {
        supplier: true,
        purchase: {
          include: {
            purchaseItems: {
              include: {
                product: true,
                unit: true,
              },
            },
          },
        },
      },
    });

    if (!debt) {
      return { success: false, error: "Debt not found" };
    }

    // Get payments separately
    const payments = await prisma.debtPayment.findMany({
      where: { supplierDebtId: id },
      include: {
        admin: {
          select: {
            id: true,
            name: true,
          },
        },
      },
      orderBy: {
        paymentDate: "desc",
      },
    });

    // Serialize
    const serializedDebt = {
      ...debt,
      totalDebt: Number(debt.totalDebt),
      paidAmount: Number(debt.paidAmount),
      remainingDebt: Number(debt.remainingDebt),
      purchase: {
        ...debt.purchase,
        totalAmount: Number(debt.purchase.totalAmount),
        discount: Number(debt.purchase.discount),
        tax: Number(debt.purchase.tax),
        grandTotal: Number(debt.purchase.grandTotal),
        paidAmount: Number(debt.purchase.paidAmount),
        purchaseItems: debt.purchase.purchaseItems.map((item) => ({
          ...item,
          quantity: Number(item.quantity),
          unitPrice: Number(item.unitPrice),
          discount: Number(item.discount),
          subtotal: Number(item.subtotal),
        })),
      },
      payments: payments.map((payment) => ({
        ...payment,
        amount: Number(payment.amount),
      })),
    };

    return { success: true, data: serializedDebt };
  } catch (error) {
    console.error("Error fetching supplier debt:", error);
    if (error instanceof Error && error.message.startsWith("Unauthorized")) {
      return { success: false, error: error.message };
    }
    return { success: false, error: "Failed to fetch debt" };
  }
}

// WS-F minor batch 5 — jam riwayat pembayaran selalu 08:00.
// Sama seperti di customer-debt.actions.ts: modal bayar memakai
// <input type="date"> sehingga "YYYY-MM-DD" diparse sebagai tengah malam
// UTC (00:00Z = 08:00 WITA). Kalau paymentDate datang tepat tengah malam
// UTC (= tanggal saja, tanpa jam), isi jamnya dengan jam sebenarnya saat
// pembayaran dicatat (jam WITA saat ini dipasang pada tanggal yang
// dipilih); kalau sudah membawa jam, dipakai apa adanya.
const WITA_OFFSET_MS = 8 * 60 * 60 * 1000;
function resolvePaymentDate(input: Date): Date {
  const d = new Date(input);
  if (Number.isNaN(d.getTime())) return new Date();
  const isMidnightUtc =
    d.getUTCHours() === 0 &&
    d.getUTCMinutes() === 0 &&
    d.getUTCSeconds() === 0 &&
    d.getUTCMilliseconds() === 0;
  if (!isMidnightUtc) return d;
  const nowWita = new Date(Date.now() + WITA_OFFSET_MS);
  return new Date(
    Date.UTC(
      d.getUTCFullYear(),
      d.getUTCMonth(),
      d.getUTCDate(),
      nowWita.getUTCHours(),
      nowWita.getUTCMinutes(),
      nowWita.getUTCSeconds(),
      nowWita.getUTCMilliseconds()
    ) - WITA_OFFSET_MS
  );
}

export async function addSupplierDebtPayment(input: AddSupplierPaymentInput, externalSession?: AuthSession | null) {
  try {
    // Sesi dibaca ulang dari header via resolveActionSession —
    // externalSession tidak dipercaya (12 Des 2026, lihat utils/api.ts).
    const session = await resolveActionSession(externalSession);
    if (!session?.user) {
      return { success: false, error: "Unauthorized" };
    }
    requirePermission(session, "MANAGE_SUPPLIER_DEBTS");
    // FIX BUILD (22 Nov 2026, z3): id disimpan ke const di sini — di dalam
    // callback transaksi, TypeScript melupakan hasil cek session.user di
    // atas, jadi pemakaian session.user.id langsung selalu error.
    const userId = session.user.id;
    const validated = addSupplierPaymentSchema.parse(input);

    // Get debt
    const debt = await prisma.supplierDebt.findUnique({
      where: { id: validated.debtId },
    });

    if (!debt) {
      return { success: false, error: "Debt not found" };
    }

    if (debt.status === DebtStatus.PAID) {
      return { success: false, error: "Debt already paid" };
    }

    // Cek awal di luar transaksi (UX saja). Cek yang menentukan ada DI DALAM
    // transaksi di bawah (M-15) — lihat komentar di sana.
    const remainingDebt = Number(debt.remainingDebt);
    if (validated.amount > remainingDebt) {
      return { success: false, error: "Payment amount exceeds remaining debt" };
    }

    // Update in transaction
    const result = await withUniqueRetry(() => prisma.$transaction(async (tx) => {
      // M-15 FIX (Nov 2026): potong sisa hutang secara atomik. Update ini
      // hanya berhasil kalau hutang belum lunas DAN sisa >= jumlah bayar,
      // jadi dua pembayaran bersamaan tidak bisa sama-sama lolos dan
      // menimpa total dengan nilai absolut dari bacaan basi.
      const claimed = await tx.supplierDebt.updateMany({
        where: {
          id: validated.debtId,
          status: { not: DebtStatus.PAID },
          remainingDebt: { gte: validated.amount },
        },
        data: {
          paidAmount: { increment: validated.amount },
          remainingDebt: { decrement: validated.amount },
        },
      });
      if (claimed.count === 0) {
        throw new Error("Payment amount exceeds remaining debt or debt already paid");
      }

      // Baca sisa terbaru (di dalam transaksi) untuk menentukan status.
      const freshDebt = await tx.supplierDebt.findUnique({
        where: { id: validated.debtId },
        include: { supplier: true },
      });
      if (!freshDebt) throw new Error("Debt not found");
      const newStatus =
        Number(freshDebt.remainingDebt) === 0 ? DebtStatus.PAID : DebtStatus.PARTIAL;
      const updatedDebt = await tx.supplierDebt.update({
        where: { id: validated.debtId },
        data: { status: newStatus },
        include: { supplier: true },
      });

      // Generate payment number
      const today = new Date();
      const dateStr = today.toISOString().split("T")[0].replace(/-/g, "");
      // Nomor dari pembayaran terakhir hari ini (urut waktu), bukan count()+1.
      const lastPayment = await tx.debtPayment.findFirst({
        where: { paymentNumber: { startsWith: `PAY-${dateStr}` } },
        orderBy: { createdAt: "desc" },
        select: { paymentNumber: true },
      });
      const lastNum = lastPayment ? parseInt(lastPayment.paymentNumber.split("-").pop() || "0") : 0;
      const paymentNumber = `PAY-${dateStr}-${String((Number.isFinite(lastNum) ? lastNum : 0) + 1).padStart(3, "0")}`;

      // Create payment record
      const payment = await tx.debtPayment.create({
        data: {
          paymentNumber,
          supplierDebtId: validated.debtId,
          amount: validated.amount,
          paymentMethod: validated.paymentMethod,
          paymentDate: resolvePaymentDate(validated.paymentDate),
          notes: validated.notes,
          adminId: userId,
        },
      });

      // FIX AUDIT (7 Des 2026, WEB-LOG-01): catat kas keluar di transaksi
      // yang sama — dulu pembayaran utang supplier tidak pernah masuk
      // CashMovement.
      await recordDebtPaymentCash(tx, {
        kind: "supplier",
        // Number()/String(): tipe zod di sini bertumpu pada enum Prisma —
        // bila client Prisma belum ter-generate, keduanya terinfer
        // unknown; di runtime nilainya sudah number/string.
        amount: Number(validated.amount),
        debtNumber: debt.debtNumber,
        paymentNumber,
        paymentMethod: String(validated.paymentMethod),
        userId,
      });

      // M-16 FIX (Nov 2026): pembayaran hutang supplier sebelumnya tidak
      // pernah memperbarui Purchase — Purchase.paidAmount selalu 0 walau
      // hutang sudah dicicil. Sekarang naik bersamaan di transaksi yang sama.
      // Catatan: model Purchase tidak punya remainingDebt; Purchase.status
      // adalah status penerimaan barang (PENDING/RECEIVED/dll), bukan status
      // bayar — jadi status Purchase TIDAK diubah di sini.
      if (debt.purchaseId) {
        await tx.purchase.update({
          where: { id: debt.purchaseId },
          data: { paidAmount: { increment: validated.amount } },
        });
      }

      return { payment, debt: updatedDebt };
    }));

    revalidatePath("/dashboard/supplier-debts");

    return {
      success: true,
      message: `Pembayaran Rp ${validated.amount.toLocaleString("id-ID")} berhasil dicatat`,
      data: {
        ...result.debt,
        totalDebt: Number(result.debt.totalDebt),
        paidAmount: Number(result.debt.paidAmount),
        remainingDebt: Number(result.debt.remainingDebt),
      },
    };
  } catch (error) {
    console.error("Error adding payment:", error);
    // FIX AUDIT (9 Des 2026, LOG-309): lihat customer-debt.actions.ts —
    // ZodError dipetakan ke pesan Indonesia generik.
    if (error instanceof Error && error.name === "ZodError") {
      return { success: false, error: "Data tidak valid." };
    }
    if (error instanceof Error) {
      return { success: false, error: error.message };
    }
    return { success: false, error: "Gagal mencatat pembayaran" };
  }
}

/**
 * Koreksi pembayaran utang supplier yang salah catat (ADMIN+ saja,
 * alasan wajib). Cermin voidCustomerDebtPayment: pembayaran asli tidak
 * dihapus, dibuat baris pembalik negatif + kas masuk kembali, sisa
 * utang dan paidAmount pembelian dikembalikan.
 */
export async function voidSupplierDebtPayment(
  paymentId: string,
  reason: string,
  externalSession?: AuthSession | null
) {
  try {
    const session = await resolveActionSession(externalSession);
    if (!session?.user) return { success: false, error: "Unauthorized" };
    requirePermission(session, "MANAGE_SUPPLIER_DEBTS");
    if (!hasMinimumRole(session, "ADMIN")) {
      return {
        success: false,
        error: "Koreksi pembayaran hanya boleh dilakukan ADMIN / SUPER_ADMIN.",
      };
    }
    const userId = session.user.id;
    const cleanReason = (reason || "").trim();
    if (cleanReason.length < 3) {
      return { success: false, error: "Alasan koreksi wajib diisi." };
    }

    const payment = await prisma.debtPayment.findUnique({
      where: { id: paymentId },
      include: { supplierDebt: true },
    });
    if (!payment || !payment.supplierDebt) {
      return { success: false, error: "Pembayaran utang supplier tidak ditemukan." };
    }
    if (Number(payment.amount) <= 0 || isVoidedPayment(payment)) {
      return {
        success: false,
        error: "Pembayaran ini sudah pernah dikoreksi / merupakan baris pembalik.",
      };
    }
    const debt = payment.supplierDebt;
    const amount = Number(payment.amount);

    await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const claimed = await tx.debtPayment.updateMany({
        where: {
          id: payment.id,
          OR: [
            { notes: null },
            { NOT: { notes: { contains: "[PEMBAYARAN DIBATALKAN/KOREKSI]" } } },
          ],
        },
        data: {
          notes: voidedPaymentNotes({
            originalNotes: payment.notes,
            reason: cleanReason,
            actorId: userId,
            at: new Date(),
          }),
        },
      });
      if (claimed.count === 0) {
        throw new Error("Pembayaran ini sudah pernah dikoreksi.");
      }

      await tx.debtPayment.create({
        data: {
          paymentNumber: reversalPaymentNumber(payment.paymentNumber),
          supplierDebtId: debt.id,
          amount: -amount,
          paymentMethod: payment.paymentMethod,
          paymentDate: new Date(),
          notes: `Pembalik pembayaran ${payment.paymentNumber} (koreksi): ${cleanReason}`,
          adminId: userId,
        },
      });

      const freshDebt = await tx.supplierDebt.update({
        where: { id: debt.id },
        data: {
          paidAmount: { decrement: amount },
          remainingDebt: { increment: amount },
        },
      });
      await tx.supplierDebt.update({
        where: { id: debt.id },
        data: {
          status: debtStatusAfterVoid({
            paidAmount: Number(freshDebt.paidAmount),
            remainingDebt: Number(freshDebt.remainingDebt),
            dueDate: freshDebt.dueDate,
            now: new Date(),
          }),
        },
      });

      await tx.cashMovement.create({
        data: {
          type: "IN",
          amount,
          description: `Koreksi pembayaran utang supplier ${debt.debtNumber} (${payment.paymentNumber}): ${cleanReason}`,
          category: "Koreksi Utang Supplier",
          userId,
        },
      });

      if (debt.purchaseId) {
        await tx.purchase.update({
          where: { id: debt.purchaseId },
          data: { paidAmount: { decrement: amount } },
        });
      }
    });

    revalidatePath("/dashboard/supplier-debts");
    return {
      success: true,
      message: `Pembayaran ${payment.paymentNumber} sebesar Rp ${amount.toLocaleString("id-ID")} berhasil dikoreksi (dibalik).`,
    };
  } catch (error) {
    console.error("Error voiding supplier debt payment:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Gagal mengoreksi pembayaran",
    };
  }
}

export async function deleteSupplierDebt(id: string, externalSession?: AuthSession | null) {
  try {
    // Sesi dibaca ulang dari header via resolveActionSession —
    // externalSession tidak dipercaya (12 Des 2026, lihat utils/api.ts).
    const session = await resolveActionSession(externalSession);
    if (!session?.user) {
      return { success: false, error: "Unauthorized" };
    }

    // Hapus utang supplier khusus ADMIN+ (DELETE_SUPPLIER_DEBT),
    // konsisten dengan hapus piutang customer.
    if (!hasPermission(session, "DELETE_SUPPLIER_DEBT")) {
      return {
        success: false,
        error: "Hanya Admin/Superadmin yang dapat menghapus utang supplier.",
      };
    }
    // Check debt and payment count
    const debt = await prisma.supplierDebt.findUnique({
      where: { id },
    });

    if (!debt) {
      return { success: false, error: "Debt not found" };
    }

    // Check payment count separately
    const paymentCount = await prisma.debtPayment.count({
      where: { supplierDebtId: id },
    });

    if (paymentCount > 0) {
      return {
        success: false,
        error: "Cannot delete debt with payment history",
      };
    }

    if (debt.status === DebtStatus.PAID) {
      return { success: false, error: "Cannot delete paid debt" };
    }

    await prisma.supplierDebt.delete({
      where: { id },
    });

    revalidatePath("/dashboard/supplier-debts");

    return {
      success: true,
      message: `Debt ${debt.debtNumber} deleted successfully`,
    };
  } catch (error) {
    console.error("Error deleting debt:", error);
    return { success: false, error: "Failed to delete debt" };
  }
}

export async function updateOverdueSupplierDebts() {
  const session = await auth();
  // M-24 FIX (Nov 2026): sama seperti updateOverdueDebts — jangan throw
  // untuk non-admin (halaman hutang supplier gagal dimuat untuk kasir).
  // Non-admin: lewati update, halaman tetap dimuat.
  if (!hasMinimumRole(session, "ADMIN")) {
    return { success: true, skipped: true, message: "Overdue update dilewati (butuh ADMIN)" };
  }
  try {
    // FIX AUDIT (9 Des 2026, LOG-403): batas hari kalender WITA — lihat
    // updateOverdueDebts di customer-debt.actions.ts.
    const today = witaTomorrowStartUtc(new Date());

    const res = await prisma.supplierDebt.updateMany({
      where: {
        dueDate: { lt: today },
        status: { in: [DebtStatus.UNPAID, DebtStatus.PARTIAL] },
      },
      data: {
        status: DebtStatus.OVERDUE,
      },
    });

    return { success: true, message: "Overdue debts updated", count: res.count };
  } catch (error) {
    console.error("Error updating overdue debts:", error);
    return { success: false, error: "Failed to update overdue debts" };
  }
}

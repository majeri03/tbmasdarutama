"use server";

import { resolveActionSession } from "@/lib/utils/api";
import { flipAllOverdueDebts } from "@/lib/services/overdue-debts.service";
import { revalidatePath } from "next/cache";
import prisma from "@/lib/prisma";
import { adjustCustomerPoints } from "@/lib/utils/stock-units";
import {
  debtStatusAfterVoid,
  isVoidedPayment,
  reversalPaymentNumber,
  voidedPaymentNotes,
} from "@/lib/pure/debt-payment-void";
import { auth } from "@/lib/auth";
import { debtPaymentNumberPrefix, nextDebtPaymentNumber } from "@/lib/pure/anomali-live";
import { DebtStatus, Prisma } from "@prisma/client";
import { addPaymentSchema, AddPaymentInput } from "@/lib/validations/customer-debt.schema";
import { hasPermission, requirePermission, requireMinimumRole, hasMinimumRole, type AuthSession } from "@/lib/utils/role";
import { withUniqueRetry, recordDebtPaymentCash, awardSettledCreditPoints } from "@/lib/utils/stock-units";
import { witaDayStartUtc, witaDayEndUtc } from "@/lib/pure/wita-days";
import { witaTomorrowStartUtc } from "@/lib/pure/wita-days";
import { buyPriceForRole } from "@/lib/pure/buy-price-visibility";

//GET ALL CUSTOMER DEBTS
export async function getAllCustomerDebts(filters?: {
  search?: string;
  customerId?: string;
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
    requirePermission(session, "VIEW_CUSTOMER_DEBTS");
    // KEPUTUSAN PEMILIK (22 Nov 2026, pentest H6 — BY-DESIGN): KASIR BOLEH
    // membaca semua piutang customer (butuh untuk menerima pembayaran).
    const where: Prisma.CustomerDebtWhereInput = {};

    if (filters?.search) {
      where.OR = [
        { debtNumber: { contains: filters.search, mode: "insensitive" } },
        { customer: { name: { contains: filters.search, mode: "insensitive" } } },
        { sale: { invoiceNumber: { contains: filters.search, mode: "insensitive" } } },
      ];
    }

    if (filters?.customerId) {
      where.customerId = filters.customerId;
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
      prisma.customerDebt.findMany({
      where,
      include: {
        customer: {
          select: {
            id: true,
            code: true,
            name: true,
            phone: true,
          },
        },
        sale: {
          select: {
            id: true,
            invoiceNumber: true,
            saleDate: true,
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
      prisma.customerDebt.count({ where }),
    ]);

    // FIX OPT-B (23 Nov 2026, N+1): dulu satu query pembayaran PER utang
    // (sampai 100 query per halaman). Sekarang satu query untuk semua
    // utang di halaman ini (customerDebtId IN ...), lalu dikelompokkan
    // di memori. Hasil sama persis: tiap utang tetap dapat daftar
    // pembayarannya terurut paymentDate desc + _count yang sama.
    const debtIds = debts.map((d) => d.id);
    const allPayments = debtIds.length > 0
      ? await prisma.debtPayment.findMany({
          where: { customerDebtId: { in: debtIds } },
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
      const list = paymentsByDebt.get(p.customerDebtId!);
      if (list) list.push(p);
      else paymentsByDebt.set(p.customerDebtId!, [p]);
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

    const serializedDebts = debtsWithPayments.map((debt) => ({
      ...debt,
      totalDebt: Number(debt.totalDebt),
      paidAmount: Number(debt.paidAmount),
      remainingDebt: Number(debt.remainingDebt),
      sale: {
        ...debt.sale,
        grandTotal: Number(debt.sale.grandTotal),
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
    console.error("Error fetching customer debts:", error);
    if (error instanceof Error && error.message.startsWith("Unauthorized")) {
      return { success: false, error: error.message };
    }
    return { success: false, error: "Failed to fetch customer debts" };
  }
}

//GET CUSTOMER DEBT STATISTICS
export async function getCustomerDebtStatistics() {
  const session = await auth();
  try {
    // FIX PENTEST (22 Nov 2026, L27): requirePermission dipindah ke DALAM
    // try supaya kegagalan auth tidak lolos sebagai 500 generik.
    requirePermission(session, "VIEW_CUSTOMER_DEBTS");
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const firstDayOfMonth = new Date(today.getFullYear(), today.getMonth(), 1);
    // FIX (25 Nov 2026, batch 8 item 225): filter "Bulan Ini" sebelumnya
    // hanya punya batas bawah (paymentDate >= 1 Nov). Pembayaran yang
    // tanggal bayarnya ditulis di bulan DEPAN (mis. salah ketik / bayar
    // bertanggal mundur-maju) ikut terhitung di bulan ini, jadi kartu
    // "Pembayaran Bulan Ini" bisa naik dari pembayaran yang bukan bulan
    // ini. Sekarang dibatasi ke bulan berjalan saja
    // (>= 1 bulan ini DAN < 1 bulan depan).
    const firstDayOfNextMonth = new Date(today.getFullYear(), today.getMonth() + 1, 1);

    const [activeDebts, overdueCount, paidThisMonth, totalActive] = await Promise.all([
      prisma.customerDebt.count({
        where: {
          status: { in: [DebtStatus.UNPAID, DebtStatus.PARTIAL] },
        },
      }),
      prisma.customerDebt.count({
        where: {
          status: DebtStatus.OVERDUE,
        },
      }),
      prisma.debtPayment.aggregate({
        _sum: { amount: true },
        where: {
          customerDebtId: { not: null },
          paymentDate: { gte: firstDayOfMonth, lt: firstDayOfNextMonth },
        },
      }),
      prisma.customerDebt.aggregate({
        _sum: { remainingDebt: true },
        where: {
          status: { in: [DebtStatus.UNPAID, DebtStatus.PARTIAL, DebtStatus.OVERDUE] },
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
    console.error("Error fetching customer debt statistics:", error);
    if (error instanceof Error && error.message.startsWith("Unauthorized")) {
      return { success: false, error: error.message };
    }
    return { success: false, error: "Failed to fetch statistics" };
  }
}

//GET CUSTOMER DEBT BY ID
export async function getCustomerDebtById(id: string, externalSession?: AuthSession | null) {
  const session = await resolveActionSession(externalSession);
  try {
    // FIX PENTEST (22 Nov 2026, L27): requirePermission dipindah ke DALAM
    // try supaya kegagalan auth tidak lolos sebagai 500 generik.
    requirePermission(session, "VIEW_CUSTOMER_DEBTS");
    const debt = await prisma.customerDebt.findUnique({
      where: { id },
      include: {
        customer: true,
        sale: {
          include: {
            saleItems: {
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

    const payments = await prisma.debtPayment.findMany({
      where: { customerDebtId: id },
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

    const serializedDebt = {
      ...debt,
      totalDebt: Number(debt.totalDebt),
      paidAmount: Number(debt.paidAmount),
      remainingDebt: Number(debt.remainingDebt),
      sale: {
        ...debt.sale,
        totalAmount: Number(debt.sale.totalAmount),
        discount: Number(debt.sale.discount),
        tax: Number(debt.sale.tax),
        grandTotal: Number(debt.sale.grandTotal),
        paidAmount: Number(debt.sale.paidAmount),
        changeAmount: Number(debt.sale.changeAmount),
        saleItems: debt.sale.saleItems.map((item) => ({
          ...item,
          // Snapshot HPP item tidak boleh bocor ke kasir (kasir
          // tetap boleh membaca piutang dan item penjualannya).
          buyPrice: buyPriceForRole(session?.user?.role, item.buyPrice),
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
    console.error("Error fetching customer debt:", error);
    if (error instanceof Error && error.message.startsWith("Unauthorized")) {
      return { success: false, error: error.message };
    }
    return { success: false, error: "Failed to fetch debt" };
  }
}

// WS-F minor batch 5 — jam riwayat pembayaran selalu 08:00.
// Modal bayar memakai <input type="date">: nilai "YYYY-MM-DD" diparse
// JS sebagai tengah malam UTC (00:00Z = 08:00 WITA), jadi pembayaran yang
// dicatat siang (~15:12/15:14) tetap tersimpan 08:00. Perbaikan di sini
// (server action, supaya berlaku untuk web + API): kalau paymentDate
// datang tepat tengah malam UTC (= tanggal saja, tanpa jam), isi jamnya
// dengan jam sebenarnya saat pembayaran dicatat (jam WITA saat ini
// dipasang pada tanggal yang dipilih). Tanggal yang dipilih pengguna
// tetap dipertahankan; hanya jamnya yang dikoreksi. Kalau paymentDate
// sudah membawa jam (mis. dari datetime-local di masa depan), dipakai
// apa adanya. Modal bayar sendiri (PaymentModal.tsx) bukan file
// workstream ini, jadi inputnya tetap type="date".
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

//ADD PAYMENT
export async function addCustomerDebtPayment(input: AddPaymentInput, externalSession?: AuthSession | null) {
  try {
    // Sesi dibaca ulang dari header via resolveActionSession —
    // externalSession tidak dipercaya (12 Des 2026, lihat utils/api.ts).
    const session = await resolveActionSession(externalSession);
    if (!session?.user) {
      return { success: false, error: "Unauthorized" };
    }
    requirePermission(session, "MANAGE_CUSTOMER_DEBTS");
    // FIX BUILD (22 Nov 2026, z3): id disimpan ke const di sini — di dalam
    // callback transaksi, TypeScript melupakan hasil cek session.user di
    // atas, jadi pemakaian session.user.id langsung selalu error.
    const userId = session.user.id;

    const validated = addPaymentSchema.parse(input);

    // 1. Ambil Data Hutang
    const debt = await prisma.customerDebt.findUnique({
      where: { id: validated.debtId },
      include: { sale: true }, // Kita butuh ini untuk update Sale nanti
    });
    
    if (!debt) {
      return { success: false, error: "Debt not found" };
    }
    if (validated.amount > Number(debt.remainingDebt)) {
      return {
        success: false,
        error: `Payment amount exceeds remaining debt (${debt.remainingDebt})`,
      };
    }
    if (debt.status === DebtStatus.PAID) {
      return { success: false, error: "Debt already paid" };
    }

    // M-15 FIX (Nov 2026): angka-angka di atas hanya cek awal (UX). Cek yang
    // menentukan ada DI DALAM transaksi di bawah: update kondisional dengan
    // increment/decrement atomik. Sebelumnya total dihitung dari bacaan di
    // luar transaksi lalu ditimpa absolut — dua pembayaran bersamaan untuk
    // sisa Rp1jt (masing-masing Rp600rb) sama-sama lolos dan hutang tercatat
    // sisa Rp400rb padahal total bayar Rp1,2jt.

    // 2. TRANSAKSI DATABASE (Update Debt + Payment + SALE)
    const result = await withUniqueRetry(() => prisma.$transaction(async (tx) => {
      // A. Potong sisa hutang secara atomik. Update ini hanya berhasil kalau
      // hutang belum lunas DAN sisa hutang >= jumlah bayar. Kalau dua
      // pembayaran bersamaan, hanya satu yang lolos — yang kedua gagal di
      // sini (bukan setelah payment tercatat).
      const claimed = await tx.customerDebt.updateMany({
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

      // B. Baca sisa terbaru (di dalam transaksi) untuk menentukan status.
      const freshDebt = await tx.customerDebt.findUnique({
        where: { id: validated.debtId },
        include: { customer: true },
      });
      if (!freshDebt) throw new Error("Debt not found");
      const newRemainingDebt = Number(freshDebt.remainingDebt);
      const newStatus = newRemainingDebt === 0 ? DebtStatus.PAID : DebtStatus.PARTIAL;
      const updatedDebt = await tx.customerDebt.update({
        where: { id: validated.debtId },
        data: { status: newStatus },
        include: { customer: true },
      });

      // Nomor PAY-YYYYMMDD-NNN dari tanggal pembayaran sebenarnya
      // (kalender WITA), urutan per tanggal — sama seperti pembayaran
      // utang supplier. Dulu nomor dibuat dari seluruh digit nomor
      // terakhir + 1, sehingga kode tanggal format lama membeku
      // (PAY-20261130005 untuk pembayaran 19 Des).
      const paymentDate = resolvePaymentDate(validated.paymentDate);
      const sameDayPayments = await tx.debtPayment.findMany({
        where: {
          paymentNumber: { startsWith: debtPaymentNumberPrefix(paymentDate) },
        },
        select: { paymentNumber: true },
      });
      const paymentNumber = nextDebtPaymentNumber(
        paymentDate,
        sameDayPayments.map((p: { paymentNumber: string }) => p.paymentNumber)
      );

      // C. Buat History Pembayaran
      const payment = await tx.debtPayment.create({
        data: {
          paymentNumber,
          customerDebtId: validated.debtId,
          amount: validated.amount,
          paymentMethod: validated.paymentMethod,
          paymentDate,
          notes: validated.notes,
          adminId: userId, // Sesuaikan dengan field Anda (adminId/createdById)
        },
      });

      // FIX AUDIT (7 Des 2026, WEB-LOG-01): catat kas masuk di transaksi
      // yang sama — dulu pembayaran piutang tidak pernah masuk CashMovement.
      await recordDebtPaymentCash(tx, {
        kind: "customer",
        // Number()/String(): tipe zod di sini bertumpu pada enum Prisma —
        // bila client Prisma belum ter-generate, keduanya terinfer
        // unknown; di runtime nilainya sudah number/string.
        amount: Number(validated.amount),
        debtNumber: debt.debtNumber,
        paymentNumber,
        paymentMethod: String(validated.paymentMethod),
        userId,
      });

      // D. Update Data Penjualan (Sale)
      // Agar status di menu 'Penjualan' ikut berubah jadi Lunas/Partial
      if (debt.saleId) {
        // Tentukan status baru untuk Sale berdasarkan pelunasan hutang
        // Jika Hutang Lunas (PAID) -> Sale jadi COMPLETED
        // Jika Masih Nyicil (PARTIAL) -> Sale tetap PENDING (atau biarkan status lama)
        const saleUpdateData: Prisma.SaleUpdateInput = {
          paidAmount: { increment: validated.amount },
        };

        // Jika hutang sudah lunas total, kita tandai Sale sebagai COMPLETED
        if (newStatus === DebtStatus.PAID) {
          saleUpdateData.status = "COMPLETED";
        }

        await tx.sale.update({
          where: { id: debt.saleId },
          data: saleUpdateData,
        });

        // Kredit yang lunas berhak atas poin seperti penjualan tunai.
        if (newStatus === DebtStatus.PAID) {
          await awardSettledCreditPoints(tx, debt.saleId);
        }
      }

      return { payment, debt: updatedDebt };
    }));

    revalidatePath("/dashboard/customer-debts");
    revalidatePath("/dashboard/sales"); // Refresh halaman sales agar angka berubah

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
    // FIX AUDIT (9 Des 2026, LOG-309): pesan ZodError mentah (string JSON
    // berbahasa Inggris) jangan diteruskan ke client — petakan ke satu
    // pesan Indonesia generik seperti toClientError di purchase.actions.ts.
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
 * Koreksi pembayaran piutang yang salah catat (ADMIN+ saja, alasan wajib).
 * Pembayaran asli tidak dihapus: dibuat baris pembalik negatif + kas
 * keluar, sisa piutang dan paidAmount penjualan dikembalikan, dan bila
 * piutang tadinya lunas (poin sudah diberikan) poin ditarik kembali
 * supaya pelunasan ulang memberi poin yang benar tepat sekali.
 */
export async function voidCustomerDebtPayment(
  paymentId: string,
  reason: string,
  externalSession?: AuthSession | null
) {
  try {
    const session = await resolveActionSession(externalSession);
    if (!session?.user) return { success: false, error: "Unauthorized" };
    requirePermission(session, "MANAGE_CUSTOMER_DEBTS");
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
      include: { customerDebt: { include: { sale: true } } },
    });
    if (!payment || !payment.customerDebt) {
      return { success: false, error: "Pembayaran piutang tidak ditemukan." };
    }
    if (Number(payment.amount) <= 0 || isVoidedPayment(payment)) {
      return {
        success: false,
        error: "Pembayaran ini sudah pernah dikoreksi / merupakan baris pembalik.",
      };
    }
    const debt = payment.customerDebt;
    const amount = Number(payment.amount);

    await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      // Klaim anti-koreksi-ganda: tanda di notes ditulis bersyarat
      // (hanya bila belum bertanda) di dalam transaksi yang sama.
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
          customerDebtId: debt.id,
          amount: -amount,
          paymentMethod: payment.paymentMethod,
          paymentDate: new Date(),
          notes: `Pembalik pembayaran ${payment.paymentNumber} (koreksi): ${cleanReason}`,
          adminId: userId,
        },
      });

      const freshDebt = await tx.customerDebt.update({
        where: { id: debt.id },
        data: {
          paidAmount: { decrement: amount },
          remainingDebt: { increment: amount },
        },
      });
      const newStatus = debtStatusAfterVoid({
        paidAmount: Number(freshDebt.paidAmount),
        remainingDebt: Number(freshDebt.remainingDebt),
        dueDate: freshDebt.dueDate,
        now: new Date(),
      });
      await tx.customerDebt.update({
        where: { id: debt.id },
        data: { status: newStatus },
      });

      await tx.cashMovement.create({
        data: {
          type: "OUT",
          amount,
          description: `Koreksi pembayaran piutang ${debt.debtNumber} (${payment.paymentNumber}): ${cleanReason}`,
          category: "Koreksi Piutang",
          userId,
        },
      });

      if (debt.saleId) {
        const sale = await tx.sale.findUnique({
          where: { id: debt.saleId },
          select: { id: true, status: true, pointsEarned: true, customerId: true },
        });
        if (sale) {
          const wasSettled = debt.status === DebtStatus.PAID;
          await tx.sale.update({
            where: { id: sale.id },
            data: {
              paidAmount: { decrement: amount },
              ...(wasSettled && sale.status === "COMPLETED"
                ? { status: "PENDING" as const }
                : {}),
              ...(wasSettled ? { pointsEarned: 0 } : {}),
            },
          });
          if (wasSettled && sale.pointsEarned > 0) {
            await adjustCustomerPoints(tx, sale.customerId, -sale.pointsEarned);
          }
        }
      }
    });

    revalidatePath("/dashboard/customer-debts");
    revalidatePath("/dashboard/sales");
    return {
      success: true,
      message: `Pembayaran ${payment.paymentNumber} sebesar Rp ${amount.toLocaleString("id-ID")} berhasil dikoreksi (dibalik).`,
    };
  } catch (error) {
    console.error("Error voiding customer debt payment:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Gagal mengoreksi pembayaran",
    };
  }
}

//DELETE CUSTOMER DEBT
export async function deleteCustomerDebt(id: string, externalSession?: AuthSession | null) {
  try {
    // Sesi dibaca ulang dari header via resolveActionSession —
    // externalSession tidak dipercaya (12 Des 2026, lihat utils/api.ts).
    const session = await resolveActionSession(externalSession);
    if (!session?.user) {
      return { success: false, error: "Unauthorized" };
    }

    // Hapus piutang khusus ADMIN+ (DELETE_CUSTOMER_DEBT). KASIR tetap
    // boleh membaca piutang dan mencatat pembayaran cicilan
    // (MANAGE_CUSTOMER_DEBTS), tapi tidak menghapus catatannya.
    // Sebelumnya gerbangnya MANAGE_CUSTOMER_DEBTS (semua role) ditambah
    // cek string role persis "KASIR" — rapuh dan tidak konsisten dengan
    // pola hapus lain.
    if (!hasPermission(session, "DELETE_CUSTOMER_DEBT")) {
      return {
        success: false,
        error: "Hanya Admin/Superadmin yang dapat menghapus piutang customer.",
      };
    }

    const debt = await prisma.customerDebt.findUnique({
      where: { id },
    });

    if (!debt) {
      return { success: false, error: "Debt not found" };
    }

    const paymentCount = await prisma.debtPayment.count({
      where: { customerDebtId: id },
    });

    if (paymentCount > 0) {
      return { success: false, error: "Cannot delete debt with payment history" };
    }

    if (debt.status === DebtStatus.PAID) {
      return { success: false, error: "Cannot delete paid debt" };
    }

    await prisma.customerDebt.delete({
      where: { id },
    });

    revalidatePath("/dashboard/customer-debts");

    return {
      success: true,
      message: `Debt ${debt.debtNumber} deleted successfully`,
    };
  } catch (error) {
    console.error("Error deleting debt:", error);
    return { success: false, error: "Failed to delete debt" };
  }
}

//UPDATE OVERDUE STATUS (Cron Job Helper)
export async function updateOverdueDebts() {
  const session = await auth();
  // M-24 FIX (Nov 2026): sebelumnya requireMinimumRole("ADMIN") THROW untuk
  // KASIR, dan karena CustomerDebtClient memanggil fungsi ini sebelum memuat
  // data, seluruh halaman hutang pelanggan gagal dimuat untuk kasir. Sekarang
  // non-admin tidak di-throw — update dilewati dan halaman tetap dimuat.
  if (!hasMinimumRole(session, "ADMIN")) {
    return { success: true, skipped: true, message: "Overdue update dilewati (butuh ADMIN)" };
  }
  try {
    // FIX AUDIT (9 Des 2026, LOG-403): batas "jatuh tempo" = hari kalender
    // WITA — utang dibalik OVERDUE mulai tanggal jatuh temponya sendiri
    // (dueDate < awal hari WITA berikutnya). Dulu tengah malam zona
    // server (UTC = 08:00 WITA), jadi flip tertinggal dari push/email.
    const today = witaTomorrowStartUtc(new Date());

    const res = await prisma.customerDebt.updateMany({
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

// Membalik status OVERDUE hutang pelanggan DAN hutang supplier yang
// lewat jatuh tempo & belum lunas — jalur halaman biasa, selalu butuh
// sesi ADMIN. Inti tanpa gerbang ada di
// services/overdue-debts.service.ts (tanpa "use server"): route cron
// /api/notifications/check-overdue yang sudah mengautentikasi
// pemanggilnya sendiri (cron secret / ADMIN+) memanggil inti itu
// langsung dari server. Dulu fungsi ini menerima parameter
// { force: true } dari pemanggil mana pun, sehingga klien tanpa login
// bisa melewati cek sesi — parameter itu sudah dihapus, argumen
// tambahan dari klien diabaikan.
export async function updateAllOverdueDebts() {
  const session = await auth();
  if (!hasMinimumRole(session, "ADMIN")) {
    return { success: true, skipped: true, message: "Overdue update dilewati (butuh ADMIN)" };
  }
  return flipAllOverdueDebts();
}

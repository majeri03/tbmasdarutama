import { NextRequest } from "next/server";
import prisma from "@/lib/prisma";
import {
  requireBotRead,
  botOk,
  botErr,
  sanitizeBotError,
  toNum,
} from "@/lib/bot-auth";

type RouteContext = { params: Promise<{ id: string }> };

/**
 * GET /api/bot/debts/customers/[id]
 * Detail satu piutang pelanggan + daftar pembayarannya (baca saja).
 * Pembayaran (DebtPayment): paymentNumber, amount, paymentDate,
 * paymentMethod, notes.
 */
export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const auth = await requireBotRead(request);
    if (!auth.ok) {
      return botErr(
        auth.status === 429
          ? "Terlalu banyak permintaan. Coba lagi sebentar lagi."
          : "Kunci bot tidak valid.",
        auth.status
      );
    }

    // R1 (v2.9.5) — detail piutang satu pelanggan adalah data sensitif
    // toko: hanya Level 1 & 2, sama seperti daftarnya yang sudah dikunci
    // di W2 (v2.9.4). Level 3 (baca saja) -> 403. Harga/stok tetap
    // terbuka untuk semua level.
    // Ditulis sebagai allowlist (bukan `=== 3`): di repo produksi tsc
    // mempersempit tipe auth.level menjadi `1 | 2` di route ini, sehingga
    // `=== 3` ditolak sebagai perbandingan yang mustahil — padahal level 3
    // tetap bisa sampai ke sini saat runtime (requireBotRead menganggap
    // header kosong/bukan-angka sebagai 3). Bentuk ini lolos tsc untuk
    // kedua pengetikan (`1 | 2` maupun `1 | 2 | 3`) dan perilakunya sama.
    if (auth.level !== 1 && auth.level !== 2) {
      return botErr(
        "Maaf, level akun ini tidak diizinkan melihat detail piutang pelanggan.",
        403
      );
    }

    const { id } = await context.params;

    const debt = await prisma.customerDebt.findUnique({
      where: { id },
      select: {
        id: true,
        debtNumber: true,
        saleId: true,
        totalDebt: true,
        paidAmount: true,
        remainingDebt: true,
        dueDate: true,
        status: true,
        notes: true,
        createdAt: true,
        customer: { select: { id: true, name: true, phone: true } },
        debtPayments: {
          select: {
            id: true,
            paymentNumber: true,
            amount: true,
            paymentDate: true,
            paymentMethod: true,
            notes: true,
          },
          orderBy: { paymentDate: "desc" },
        },
      },
    });

    if (!debt) {
      return botErr("Piutang tidak ditemukan.", 404);
    }

    return botOk({
      id: debt.id,
      debtNumber: debt.debtNumber,
      customer: {
        id: debt.customer.id,
        name: debt.customer.name,
        phone: debt.customer.phone,
      },
      saleId: debt.saleId,
      totalDebt: toNum(debt.totalDebt),
      paidAmount: toNum(debt.paidAmount),
      remainingDebt: toNum(debt.remainingDebt),
      dueDate: debt.dueDate,
      status: debt.status,
      notes: debt.notes,
      createdAt: debt.createdAt,
      payments: debt.debtPayments.map((p) => ({
        id: p.id,
        paymentNumber: p.paymentNumber,
        amount: toNum(p.amount),
        paymentDate: p.paymentDate,
        paymentMethod: p.paymentMethod,
        notes: p.notes,
      })),
    });
  } catch (error) {
    console.error("[API_BOT_DEBTS_CUSTOMERS_ID_GET_ERROR]", error);
    return botErr(sanitizeBotError(error), 500);
  }
}

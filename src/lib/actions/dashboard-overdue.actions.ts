"use server";

import { DebtStatus } from "@prisma/client";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { requirePermission } from "../utils/role";

/**
 * Widget piutang jatuh tempo di dashboard: piutang yang sisa bayarnya
 * masih ada dan tanggal jatuh temponya sudah lewat — termasuk status
 * OVERDUE (kartu piutang lama tidak menghitung status itu) maupun
 * UNPAID/PARTIAL yang tanggalnya sudah lewat tetapi statusnya belum
 * diubah tugas harian.
 */
export async function getOverdueDebtsWidget() {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false, error: "Unauthorized" };
    }
    requirePermission(session, "VIEW_DASHBOARD_STATS");

    const now = new Date();
    const where = {
      status: {
        in: [DebtStatus.UNPAID, DebtStatus.PARTIAL, DebtStatus.OVERDUE],
      },
      remainingDebt: { gt: 0 },
      dueDate: { lt: now },
    };

    const [agg, top] = await Promise.all([
      prisma.customerDebt.aggregate({
        where,
        _count: { _all: true },
        _sum: { remainingDebt: true },
      }),
      prisma.customerDebt.findMany({
        where,
        orderBy: { dueDate: "asc" },
        take: 5,
        select: {
          id: true,
          debtNumber: true,
          dueDate: true,
          remainingDebt: true,
          customer: { select: { name: true } },
        },
      }),
    ]);

    return {
      success: true,
      data: {
        count: agg._count._all,
        totalRemaining: Number(agg._sum.remainingDebt || 0),
        items: top.map((debt: (typeof top)[number]) => ({
          id: debt.id,
          debtNumber: debt.debtNumber,
          customerName: debt.customer.name,
          dueDate: debt.dueDate,
          remainingDebt: Number(debt.remainingDebt),
          daysOverdue: Math.floor(
            (now.getTime() - debt.dueDate.getTime()) / (24 * 60 * 60 * 1000)
          ),
        })),
      },
    };
  } catch (error) {
    console.error("Get overdue debts widget error:", error);
    return { success: false, error: "Gagal mengambil piutang jatuh tempo" };
  }
}

// Balik status OVERDUE hutang pelanggan + supplier — SENGAJA tanpa
// "use server".
//
// Dulu fungsi ini hidup di customer-debt.actions.ts ("use server")
// dengan parameter `options.force`: klien tanpa login bisa memanggil
// server action itu langsung dengan { force: true } dan melewati cek
// sesi ADMIN, memicu tulis status OVERDUE + membaca jumlahnya (pola
// yang sama dengan externalSession yang sudah ditutup).
//
// Sekarang: inti tanpa gerbang ada di sini dan hanya bisa dipanggil
// dari server. Action publik updateAllOverdueDebts selalu mengecek
// sesi ADMIN dulu; route cron yang sudah mengautentikasi pemanggilnya
// sendiri (cron secret / ADMIN+) memanggil fungsi ini langsung.

import prisma from "@/lib/prisma";
import { witaTomorrowStartUtc } from "@/lib/pure/wita-days";

/**
 * Balik UNPAID/PARTIAL yang lewat jatuh tempo menjadi OVERDUE untuk
 * piutang pelanggan DAN utang supplier. Tanpa cek sesi — pemanggil
 * WAJIB sudah mengautentikasi dirinya (sesi ADMIN atau cron secret).
 */
export async function flipAllOverdueDebts() {
  try {
    // Batas "jatuh tempo" = hari kalender WITA: utang dibalik OVERDUE
    // mulai tanggal jatuh temponya sendiri (dueDate < awal hari WITA
    // berikutnya), sama seperti updateOverdueDebts di action.
    const today = witaTomorrowStartUtc(new Date());
    const [customer, supplier] = await Promise.all([
      prisma.customerDebt.updateMany({
        where: { dueDate: { lt: today }, status: { in: ["UNPAID", "PARTIAL"] } },
        data: { status: "OVERDUE" },
      }),
      prisma.supplierDebt.updateMany({
        where: { dueDate: { lt: today }, status: { in: ["UNPAID", "PARTIAL"] } },
        data: { status: "OVERDUE" },
      }),
    ]);
    return {
      success: true,
      message: "Overdue debts updated",
      count: customer.count + supplier.count,
      customerCount: customer.count,
      supplierCount: supplier.count,
    };
  } catch (error) {
    console.error("Error updating overdue debts:", error);
    return { success: false, error: "Failed to update overdue debts" };
  }
}

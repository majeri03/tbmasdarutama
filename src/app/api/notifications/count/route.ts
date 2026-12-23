import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/utils/api';
import { hasMinimumRole } from '@/lib/utils/role';
import prisma from '@/lib/prisma';
import { Prisma, Role } from '@prisma/client';
// FIX AUDIT (9 Des 2026, LOG-403/411): hari WITA, bukan tengah malam server.
import { witaDayStartUtc, witaTomorrowStartUtc } from '@/lib/pure/wita-days';

/**
 * GET /api/notifications/count
 *
 * PENTEST FIX (22 Nov 2026, M23): dulu tanpa cek role — KASIR mana pun
 * mendapat hitungan bisnis seluruh toko (DO PENDING, piutang jatuh tempo,
 * order hari ini). Sekarang hitungan bisnis hanya untuk ADMIN+.
 * Non-ADMIN tetap mendapat angka loncengnya sendiri: jumlah notifikasi
 * belum dibaca yang memang ditujukan ke user/role-nya (scope sama seperti
 * GET /api/notifications), supaya badge notifikasi APK tetap jalan.
 */
export async function GET() {
  try {
    const session = await getAuthenticatedUser();
    if (!session?.user) {
      return NextResponse.json({ success: false, message: 'Unauthorized' }, { status: 401 });
    }

    // FIX AUDIT (9 Des 2026, LOG-411): todayStart = awal hari WITA
    // (dulu tengah malam zona server = 08:00 WITA, jadi penjualan
    // 00:00–08:00 WITA tidak terhitung sebagai "hari ini").
    const todayStart = witaDayStartUtc(new Date());
    // Batas "jatuh tempo" yang sama seperti cron (LOG-403): awal hari
    // WITA berikutnya — utang yang jatuh tempo hari ini sudah terhitung.
    const overdueCutoff = witaTomorrowStartUtc(new Date());

    if (hasMinimumRole(session, 'ADMIN')) {
      // NOTE (Nov 2026): hitungan WaOrder DIHAPUS — endpoint WA order & bot
      // dihapus atas permintaan pemilik. Field `waOrders` dipertahankan = 0
      // supaya APK lama yang membaca field ini tidak error.
      const [deliveriesPending, overdueCustomer, overdueSupplier, todayOrders] = await Promise.all([
        prisma.deliveryOrder.count({
          where: { status: 'PENDING' }
        }),
        // FIX AUDIT (9 Des 2026, LOG-411): hanya sisa > 0 yang dihitung
        // (dulu baris sisa 0 tapi status masih UNPAID ikut terhitung),
        // dan utang SUPPLIER ikut dihitung (dulu hanya piutang).
        prisma.customerDebt.count({
          where: {
            status: { in: ['UNPAID', 'PARTIAL', 'OVERDUE'] },
            remainingDebt: { gt: 0 },
            dueDate: { lt: overdueCutoff }
          }
        }),
        prisma.supplierDebt.count({
          where: {
            status: { in: ['UNPAID', 'PARTIAL', 'OVERDUE'] },
            remainingDebt: { gt: 0 },
            dueDate: { lt: overdueCutoff }
          }
        }),
        prisma.sale.count({
          where: { createdAt: { gte: todayStart } }
        })
      ]);
      const overdueDebts = overdueCustomer + overdueSupplier;

      const totalUnread = deliveriesPending + overdueDebts;

      return NextResponse.json({
        success: true,
        data: {
          total: totalUnread,
          waOrders: 0,
          deliveries: deliveriesPending,
          overdueDebts,
          todayOrders
        }
      });
    }

    // Non-ADMIN: hanya hitungan notifikasi miliknya sendiri.
    const userRole = session.user.role as Role;
    const unreadCount = await prisma.notification.count({
      where: {
        OR: [
          { userId: session.user.id },
          // Baris bersama lama saja; baris personal orang lain
          // (role null) tidak boleh ikut terhitung.
          { userId: null, role: userRole },
          { userId: null, role: null },
          ...(userRole === 'SUPER_ADMIN'
            ? [{ userId: null, role: 'ADMIN' as Role }]
            : []),
        ],
        isRead: false,
      } satisfies Prisma.NotificationWhereInput,
    });

    return NextResponse.json({
      success: true,
      data: {
        total: unreadCount,
        waOrders: 0,
        deliveries: 0,
        overdueDebts: 0,
        todayOrders: 0
      }
    });
  } catch (error) {
    console.error('[API NOTIFICATIONS COUNT]', error);
    return NextResponse.json(
      { success: false, message: 'Gagal mengambil jumlah notifikasi' },
      { status: 500 }
    );
  }
}

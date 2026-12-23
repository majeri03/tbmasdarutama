import { Expo, ExpoPushMessage, ExpoPushTicket } from 'expo-server-sdk';
import prisma from '@/lib/prisma';
import { DebtStatus, NotificationType, Prisma, Role } from '@prisma/client';
import { sendEmail, generateDebtDueEmail, type DebtDueEmailRow } from '@/lib/utils/email';
import { isUniqueViolation } from '@/lib/utils/stock-units';
// FIX AUDIT (9 Des 2026, LOG-403): SATU definisi "jatuh tempo" (hari
// kalender WITA) untuk semua jalur — lihat src/lib/pure/wita-days.ts.
import {
  WITA_OFFSET_MS,
  witaDayNumber,
  witaDayStartUtc,
  witaTomorrowStartUtc,
  witaDateLabel,
} from '@/lib/pure/wita-days';
import {
  kasirSafeNotificationBody,
  kasirSafeNotificationParams,
  notificationTargetRoles,
} from '@/lib/pure/notification-scope';

const expo = new Expo();

export interface SendNotificationOptions {
  userId?: string;
  role?: Role;
  title: string;
  body: string;
  type: NotificationType;
  screen?: string;
  params?: Record<string, unknown>;
  channelId?: string;
  /** Kunci dedup lintas jalur (push vs polling vs lokal), mis. `sale-<id>`. */
  dedupKey?: string;
  /**
   * FIX AUDIT (9 Des 2026, LOG-407): id baris NOTIFIKASI yang
   * deterministik (mis. `debt-due:<debtId>:<tanggal-WITA>`). Dua pemicu
   * bersamaan yang membuat baris yang sama -> yang kedua mendapat
   * P2002 dan dianggap duplikat, bukan push ganda. Tanpa ini dedup
   * check-then-create bisa lolos berdua.
   */
  dedupId?: string;
}

/** Hasil pengiriman push (FIX AUDIT 9 Des 2026, LOG-406). */
export interface SendNotificationResult {
  /** Jumlah perangkat yang menerima tiket sukses dari Expo. */
  delivered: number;
  /** Jumlah perangkat yang gagal (tiket error / chunk error). */
  failed: number;
  /** Jumlah perangkat yang dicoba dikirimi (token valid). */
  attempted: number;
  /** True bila baris ini sudah dibuat pemicu lain yang bersamaan (LOG-407). */
  duplicate: boolean;
  /** Id baris Notification yang dibuat (undefined bila duplikat). */
  notificationId?: string;
}

export class NotificationService {
  /**
   * FIX AUDIT (9 Des 2026, LOG-406): mengembalikan HASIL kirim
   * (delivered/failed/attempted), bukan void — pemanggil (cron)
   * menghitung hanya push yang benar-benar terkirim, dan kegagalan
   * total tidak lagi dilaporkan sebagai "dikirim".
   * FIX AUDIT (9 Des 2026, LOG-407): bila `dedupId` diisi, baris dibuat
   * dengan id deterministik itu — pemicu bersamaan kedua mendapat
   * P2002 dan dikembalikan sebagai duplicate (bukan push ganda).
   * FIX AUDIT (9 Des 2026, LOG-418): badge = jumlah belum dibaca
   * pemilik token itu (bukan hardcode 1).
   */
  static async send(options: SendNotificationOptions): Promise<SendNotificationResult> {
    try {
      // PENTEST FIX (22 Nov 2026, L15): notifikasi personal (userId)
      // tidak boleh membawa role — kalau keduanya terisi, baris itu
      // akan terlihat oleh semua pemegang role tersebut (celah laten
      // OR di query notifikasi). Paksa role=null untuk notifikasi personal.
      const effectiveRole = options.userId ? null : (options.role ?? null);
      if (options.userId && options.role) {
        console.warn(
          `[NotificationService] send() dipanggil dengan userId + role sekaligus (type=${options.type}) — role diabaikan, notifikasi dicatat sebagai personal.`,
        );
      }

      // 1. Simpan ke database: SATU BARIS PER PENGGUNA penerima, supaya
      // isRead benar-benar per pengguna (dulu satu baris bersama per
      // role: satu kasir menandai dibaca, semua kasir ikut terbaca).
      // Tanpa tabel baru/migrasi. Bila tidak ada pengguna aktif di role
      // tujuan, simpan satu baris bersama seperti dulu supaya catatannya
      // tidak hilang. Id deterministik per pengguna bila dedupId diisi.
      const targetRoles = notificationTargetRoles(effectiveRole) as Role[];
      const recipients = options.userId
        ? [{ id: options.userId }]
        : await prisma.user.findMany({
            where: { role: { in: targetRoles }, isActive: true },
            select: { id: true },
          });
      const rowIdByUser = new Map<string, string>();
      let saved: { id: string } | null = null;
      let duplicateRows = 0;
      const rowTargets: Array<{ userId: string | null; role: Role | null }> =
        recipients.length > 0
          ? recipients.map((r: { id: string }) => ({ userId: r.id, role: null }))
          : [{ userId: null, role: effectiveRole }];
      for (const target of rowTargets) {
        try {
          const row = await prisma.notification.create({
            data: {
              ...(options.dedupId
                ? {
                    id: target.userId
                      ? `${options.dedupId}:${target.userId}`
                      : options.dedupId,
                  }
                : {}),
              userId: target.userId,
              role: target.role,
              title: options.title,
              body: options.body,
              type: options.type,
              screen: options.screen ?? null,
              params: (options.params as Prisma.InputJsonValue) ?? undefined,
              isRead: false,
            },
            select: { id: true },
          });
          if (!saved) saved = row;
          if (target.userId) rowIdByUser.set(target.userId, row.id);
        } catch (err) {
          if (options.dedupId && isUniqueViolation(err)) {
            duplicateRows++;
            continue;
          }
          throw err;
        }
      }
      if (!saved) {
        // Semua baris sudah dibuat pemicu lain yang bersamaan (LOG-407).
        return { delivered: 0, failed: 0, attempted: 0, duplicate: true };
      }
      if (duplicateRows > 0) {
        console.warn(
          `[NotificationService] ${duplicateRows} baris notifikasi sudah ada (dedup), sisanya dibuat baru.`,
        );
      }

      // 2. Query target tokens + pemiliknya (untuk badge per user).
      // tokenOwner: token -> { userId, role }.
      const tokenOwner = new Map<string, { userId: string; role: Role }>();

      if (options.userId) {
        const devs = await prisma.deviceToken.findMany({
          where: { userId: options.userId },
          select: { token: true, userId: true },
        });
        const u = await prisma.user.findUnique({
          where: { id: options.userId },
          select: { id: true, role: true, expoPushToken: true },
        });
        for (const d of devs) {
          if (u) tokenOwner.set(d.token, { userId: d.userId, role: u.role as Role });
        }
        if (u?.expoPushToken && !tokenOwner.has(u.expoPushToken)) {
          tokenOwner.set(u.expoPushToken, { userId: u.id, role: u.role as Role });
        }
      } else {
        // Role ADMIN hanya SUPER_ADMIN + ADMIN — KASIR tidak lagi
        // menerima push admin berisi nama + nominal (LOG-414).
        const targetRoles: Role[] = notificationTargetRoles(options.role) as Role[];
        const devs = await prisma.deviceToken.findMany({
          where: { user: { role: { in: targetRoles }, isActive: true } },
          select: { token: true, userId: true, user: { select: { role: true } } },
        });
        for (const d of devs) {
          tokenOwner.set(d.token, { userId: d.userId, role: d.user.role as Role });
        }

        const users = await prisma.user.findMany({
          where: { role: { in: targetRoles }, isActive: true, expoPushToken: { not: null } },
          select: { id: true, role: true, expoPushToken: true },
        });
        for (const u of users) {
          if (u.expoPushToken && !tokenOwner.has(u.expoPushToken)) {
            tokenOwner.set(u.expoPushToken, { userId: u.id, role: u.role as Role });
          }
        }
      }

      const validTokens = [...tokenOwner.keys()].filter((t) => Expo.isExpoPushToken(t));
      if (validTokens.length === 0) {
        // FIX (Nov 2026): sebelumnya diam-diam return di sini, jadi notifikasi
        // tersimpan di DB tapi tidak ada push — dan tidak ada jejak di log.
        // Sekarang dicatat supaya ketahuan kalau token HP belum terdaftar.
        // Baris tetap DISIMPAN (jadi masih terbaca di lonceng web) — hanya
        // hitungan "terkirim" yang 0 (LOG-406).
        console.warn(
          `[NotificationService] TIDAK ADA TOKEN VALID untuk "${options.title}" (type=${options.type}, role=${options.role ?? '-'}, userId=${options.userId ?? '-'}, total token di DB=${tokenOwner.size}). Push TIDAK dikirim, hanya tersimpan di DB. Cek: APK sudah login & izinkan notifikasi? Token sudah masuk tabel device_tokens?`,
        );
        return { delivered: 0, failed: 0, attempted: 0, duplicate: false, notificationId: saved.id };
      }

      // 3. Badge per pemilik = jumlah notifikasi belum dibaca miliknya
      // (scope sama seperti GET /api/notifications). Baris yang baru
      // dibuat sudah terhitung karena dibuat di langkah 1.
      const badgeByUser = new Map<string, number>();
      for (const owner of new Set([...tokenOwner.values()].map((o) => o.userId))) {
        const ownerRole = [...tokenOwner.values()].find((o) => o.userId === owner)?.role;
        if (!ownerRole) continue;
        try {
          const count = await prisma.notification.count({
            where: {
              OR: [
                { userId: owner },
                // Baris bersama lama saja: userId kosong. Baris personal
                // orang lain (role null) tidak boleh ikut terhitung.
                { userId: null, role: ownerRole },
                { userId: null, role: null },
                ...(ownerRole === 'SUPER_ADMIN'
                  ? [{ userId: null, role: 'ADMIN' as Role }]
                  : []),
              ],
              isRead: false,
            },
          });
          badgeByUser.set(owner, count);
        } catch {
          // Badge gagal dihitung -> kirim tanpa badge (jangan gagalkan push).
        }
      }

      // 4. Bangun payload pesan
      const messages: ExpoPushMessage[] = validTokens.map((token) => {
        const owner = tokenOwner.get(token);
        const badge = owner ? badgeByUser.get(owner.userId) : undefined;
        // Push ke KASIR tanpa nominal/nama sensitif (LOG-414).
        const isKasir = owner?.role === 'KASIR';
        return {
          to: token,
          sound: 'masdar_utama.mp3',
          title: options.title,
          body: isKasir
            ? kasirSafeNotificationBody(options.type, options.body)
            : options.body,
          data: {
            id: (owner && rowIdByUser.get(owner.userId)) || saved.id,
            type: options.type,
            screen: options.screen ?? 'NotificationCenter',
            params: isKasir
              ? kasirSafeNotificationParams(options.params)
              : (options.params ?? {}),
            ...(options.dedupKey ? { dedupKey: options.dedupKey } : {}),
          },
          channelId: options.channelId ?? 'masdar_channel_v3',
          priority: 'high',
          ...(badge !== undefined ? { badge } : {}),
        };
      });

      // 5. Batching & pengiriman — hitung tiket sukses/gagal (LOG-406).
      let delivered = 0;
      let failed = 0;
      const chunks = expo.chunkPushNotifications(messages);
      for (const chunk of chunks) {
        try {
          const tickets: ExpoPushTicket[] = await expo.sendPushNotificationsAsync(chunk);
          for (let i = 0; i < tickets.length; i++) {
            const ticket = tickets[i];
            if (ticket.status === 'ok') {
              delivered++;
              continue;
            }
            failed++;
            if (ticket.details?.error === 'DeviceNotRegistered') {
              const msg = chunk[i];
              const deadToken = typeof msg.to === 'string' ? msg.to : (Array.isArray(msg.to) ? msg.to[0] : null);
              if (deadToken && typeof deadToken === 'string') {
                await prisma.deviceToken.deleteMany({ where: { token: deadToken } }).catch(() => {});
                await prisma.user.updateMany({ where: { expoPushToken: deadToken }, data: { expoPushToken: null } }).catch(() => {});
              }
            } else {
              // FIX (Nov 2026): error push selain DeviceNotRegistered sebelumnya
              // diabaikan begitu saja. Sekarang dicatat, mis. FCM belum
              // dikonfigurasi di Expo / token tidak valid.
              console.error('[NotificationService] Push ticket error:', ticket.details?.error, ticket.message ?? '');
            }
          }
        } catch (e) {
          // Seluruh chunk gagal (mis. Expo down) — semua tiket di chunk
          // itu dihitung gagal supaya tidak dilaporkan "terkirim".
          failed += chunk.length;
          console.error('[NotificationService] Push chunk error:', e);
        }
      }

      // Gagal total padahal token dicoba: hapus baris supaya dedup 24 jam
      // tidak memblokir percobaan ulang (cron/manual berikutnya) — push
      // yang tidak pernah sampai tidak boleh mengunci hari itu (LOG-406).
      // Bila tidak ada token sama sekali (langkah 2), baris dipertahankan
      // supaya tetap terbaca di lonceng web.
      if (delivered === 0 && failed > 0) {
        const createdIds = [saved.id, ...rowIdByUser.values()];
        await prisma.notification
          .deleteMany({ where: { id: { in: Array.from(new Set(createdIds)) } } })
          .catch(() => {});
        return { delivered: 0, failed, attempted: validTokens.length, duplicate: false };
      }
      return { delivered, failed, attempted: validTokens.length, duplicate: false, notificationId: saved.id };
    } catch (err) {
      console.error('[NotificationService] Error dispatching notification:', err);
      return { delivered: 0, failed: 0, attempted: 0, duplicate: false };
    }
  }

  static async onNewOrder(saleId: string, invoiceNumber: string, customerName: string, amount: number) {
    const title = '🛒 Pesanan Baru Masuk!';
    const body = `${customerName} — Invoice #${invoiceNumber} (Rp ${amount.toLocaleString('id-ID')})`;
    // Jaring pengaman: kalau ada pemanggil ganda di masa depan, notif yang sama
    // (judul+isi persis) tidak terkirim 2x dalam 5 menit.
    if (await this.alreadyNotifiedRecently('NEW_ORDER', title, body, 5 / 60)) return;
    await this.send({
      role: 'ADMIN',
      title,
      body,
      type: 'NEW_ORDER',
      screen: 'History',
      // invoiceNumber dibaca TransactionHistoryScreen untuk auto-filter saat diketuk.
      params: { saleId, invoiceNumber },
      channelId: 'masdar_channel_v3',
      dedupKey: `sale-${saleId}`,
    });
  }

  // NOTE (Nov 2026): onWaOrderReceived DIHAPUS bersama endpoint WA order
  // (src/app/api/wa-orders dihapus — pemilik tidak memakai order WA / bot).
  // Satu-satunya pemanggil method ini adalah route WA yang sudah dihapus.

  static async onDeliveryUpdate(doId: string, doNumber: string, status: string) {
    const statusLabel: Record<string, string> = {
      IN_TRANSIT: '🚛 Barang Sedang Diantar',
      DELIVERED: '✅ Pengiriman Selesai / Terkirim',
      PENDING: '📦 Surat Jalan Baru Siap Muat',
      // FIX (22 Nov 2026): label CANCELLED — sebelumnya pembatalan DO jatuh
      // ke judul generik 'Update Pengiriman'.
      CANCELLED: '❌ Pengiriman Dibatalkan',
    };
    const title = statusLabel[status] ?? 'Update Pengiriman';
    const body = `Surat Jalan #${doNumber} status: ${status}`;

    // FIX (22 Nov 2026): dedup backend 5 menit (DO + status yang sama),
    // seperti onNewOrder. Sebelumnya kalau dipanggil 2x, backend menulis
    // 2 baris DB + 2 push dan hanya mengandalkan dedup di APK.
    if (await this.alreadyNotifiedRecently('DELIVERY_UPDATE', title, body, 5 / 60)) return;

    await this.send({
      role: 'ADMIN',
      title,
      body,
      type: 'DELIVERY_UPDATE',
      screen: 'Delivery',
      // doNumber dibaca DeliveryScreen untuk auto-filter saat diketuk.
      params: { doId, doNumber },
      channelId: 'masdar_channel_v3',
      dedupKey: `do-${doId}-${status}`,
    });

    // NOTE (22 Nov 2026): cabang kirim ke sopir (parameter driverUserId)
    // DIHAPUS — tidak ada kaitan sopir↔akun di model data (DeliveryOrder
    // .driver dan FleetVehicle.driverName hanya nama bebas), dan kedua
    // pemanggil memang selalu mengoper undefined, jadi cabang itu mati.
    // Kalau nanti ada akun sopir yang terikat ke DO, hidupkan lagi dengan
    // userId sopir yang benar.
  }

  static async onPaymentReceived(
    name: string,
    amount: number,
    // FIX (22 Nov 2026): pembayaran utang SUPPLIER sebelumnya tidak pernah
    // ternotifikasi. Parameter kind membedakan piutang customer vs utang
    // supplier; default 'customer' supaya pemanggil lama tidak berubah.
    kind: 'customer' | 'supplier' = 'customer',
  ) {
    const isSupplier = kind === 'supplier';
    await this.send({
      role: 'ADMIN',
      title: isSupplier ? '💰 Pembayaran Utang Supplier' : '💰 Pembayaran Piutang Masuk',
      body: isSupplier
        ? `Utang ke ${name} dibayar Rp ${amount.toLocaleString('id-ID')}`
        : `${name} membayar cicilan/pelunasan Rp ${amount.toLocaleString('id-ID')}`,
      type: 'PAYMENT_RECEIVED',
      screen: 'Debt',
      // Nama dibaca DebtScreen untuk auto-filter saat diketuk.
      params: isSupplier ? { supplierName: name } : { customerName: name },
      channelId: 'masdar_channel_v3',
      // Sengaja tanpa dedupKey: dua pembayaran sah yang sama (nama +
      // jumlah sama) dalam waktu berdekatan harus tetap terkirim dua-duanya.
    });
  }

  // ── FIX (Nov 2026): pemicu yang sebelumnya tidak ada sama sekali ──────────
  // onDebtOverdue / onLowStock ada idenya di notify.ts tapi tidak pernah
  // dipanggil dari mana pun, jadi hutang jatuh tempo & stok rendah tidak
  // pernah jadi push. Keduanya didedup 24 jam supaya tidak spam tiap cek.

  private static async alreadyNotifiedRecently(
    type: NotificationType,
    title: string,
    body: string,
    hours = 24,
  ): Promise<boolean> {
    const since = new Date(Date.now() - hours * 60 * 60 * 1000);
    const existing = await prisma.notification.findFirst({
      where: { type, title, body, createdAt: { gte: since } },
      select: { id: true },
    });
    return !!existing;
  }

  /** Tanggal WITA hari ini "2026-12-09" — bagian dari id dedup (LOG-407). */
  private static witaDateString(d: Date): string {
    return new Date(d.getTime() + WITA_OFFSET_MS).toISOString().slice(0, 10);
  }

  /**
   * Piutang pelanggan jatuh tempo. Return true hanya bila push
   * benar-benar terkirim ke minimal 1 perangkat (LOG-406).
   * FIX AUDIT (9 Des 2026, LOG-405): body membawa nomor utang, jadi dua
   * utang pelanggan yang sama + sisa yang sama tidak lagi bertabrakan
   * di dedup. Params membawa debtId/debtNumber/kind supaya ketukan
   * membuka layar yang benar + terfilter (LOG-409).
   */
  static async onDebtOverdue(
    customerName: string,
    amount: number,
    debtId?: string,
    debtNumber?: string,
  ): Promise<boolean> {
    const title = '⚠️ Piutang Jatuh Tempo';
    const body = debtNumber
      ? `${customerName} — ${debtNumber} — Sisa Rp ${Number(amount).toLocaleString('id-ID')}`
      : `${customerName} — Sisa Rp ${Number(amount).toLocaleString('id-ID')}`;
    if (await this.alreadyNotifiedRecently('DEBT_DUE', title, body)) return false;
    const result = await this.send({
      role: 'ADMIN',
      title,
      body,
      type: 'DEBT_DUE',
      screen: 'Debt',
      params: { customerName, debtId: debtId ?? null, debtNumber: debtNumber ?? null, kind: 'customer' },
      channelId: 'masdar_channel_v3',
      // Id deterministik per utang per hari WITA (LOG-407).
      dedupId: debtId ? `debt-due:${debtId}:${this.witaDateString(new Date())}` : undefined,
    });
    return !result.duplicate && result.delivered > 0;
  }

  /**
   * Utang SUPPLIER jatuh tempo — cermin onDebtOverdue.
   * FIX AUDIT (9 Des 2026, LOG-401): sebelumnya utang supplier TIDAK
   * PERNAH dapat push (hanya email). Sekarang di-push sama seperti
   * piutang, dengan judul/body/params sendiri supaya tidak tertukar.
   */
  static async onSupplierDebtOverdue(
    supplierName: string,
    amount: number,
    debtId?: string,
    debtNumber?: string,
  ): Promise<boolean> {
    const title = '⚠️ Utang Supplier Jatuh Tempo';
    const body = debtNumber
      ? `${supplierName} — ${debtNumber} — Sisa Rp ${Number(amount).toLocaleString('id-ID')}`
      : `${supplierName} — Sisa Rp ${Number(amount).toLocaleString('id-ID')}`;
    if (await this.alreadyNotifiedRecently('DEBT_DUE', title, body)) return false;
    const result = await this.send({
      role: 'ADMIN',
      title,
      body,
      type: 'DEBT_DUE',
      screen: 'Debt',
      params: { supplierName, debtId: debtId ?? null, debtNumber: debtNumber ?? null, kind: 'supplier' },
      channelId: 'masdar_channel_v3',
      dedupId: debtId ? `debt-due:${debtId}:${this.witaDateString(new Date())}` : undefined,
    });
    return !result.duplicate && result.delivered > 0;
  }

  /** Stok di bawah minimum. Return false kalau sudah dikirim <24 jam lalu. */
  // WS-2 (25 Nov 2026): params WAJIB membawa productId — sebelumnya tidak
  // ada params sama sekali, jadi ketukan notifikasi stok rendah di APK hanya
  // membuka daftar produk umum (pengguna harus mencari sendiri produknya).
  // Sekarang APK membuka modal detail produk itu langsung.
  static async onLowStock(productId: string, productName: string, currentStock: number, minStock: number): Promise<boolean> {
    const title = '📉 Stok Rendah!';
    const body = `${productName} tersisa ${currentStock} (min. ${minStock}). Segera lakukan pembelian.`;
    if (await this.alreadyNotifiedRecently('LOW_STOCK', title, body)) return false;
    // FIX AUDIT (9 Des 2026, LOG-406/407): true hanya bila benar-benar
    // terkirim; id deterministik per produk per hari WITA.
    const result = await this.send({
      role: 'ADMIN',
      title,
      body,
      type: 'LOW_STOCK',
      screen: 'Products',
      params: { productId, productName },
      channelId: 'masdar_channel_v3',
      dedupId: `low-stock:${productId}:${this.witaDateString(new Date())}`,
    });
    return !result.duplicate && result.delivered > 0;
  }

  /** Cek stok rendah hanya untuk produk yang baru terjual (dipanggil setelah POS). */
  static async checkLowStockForProductIds(productIds: string[]): Promise<number> {
    if (productIds.length === 0) return 0;
    const products = await prisma.product.findMany({
      where: { id: { in: productIds } },
      select: { id: true, name: true, currentStock: true, minStock: true },
    });
    let sent = 0;
    for (const p of products) {
      if (p.minStock > 0 && p.currentStock <= p.minStock) {
        if (await this.onLowStock(p.id, p.name, p.currentStock, p.minStock)) sent++;
      }
    }
    return sent;
  }

  /**
   * Cek berkala (dipanggil endpoint /api/notifications/check-overdue):
   * semua piutang yang sudah lewat jatuh tempo + semua produk stok rendah.
   * Dipakai cron harian — dedup 24 jam ada di onDebtOverdue / onLowStock.
   */
  static async checkOverdueAndLowStock(): Promise<{ debtSent: number; stockSent: number }> {
    // FIX (22 Nov 2026): proses per halaman sampai habis, bukan cap 50
    // hutang / 200 produk. Hutang ke-51+ sebelumnya tidak pernah
    // ternotifikasi pada run itu. Dedup 24 jam di onDebtOverdue /
    // onLowStock tetap membatasi spam.
    //
    // FIX AUDIT (9 Des 2026, LOG-403): batas "jatuh tempo" adalah hari
    // kalender WITA, bukan instan — utang jatuh tempo PADA hari ini
    // (WITA) sudah diingatkan hari ini juga: dueDate < awal hari WITA
    // berikutnya. Dulu `dueDate < now` membuat utang yang dibuat siang
    // baru di-push besok, sementara email sudah menyebutnya jatuh tempo
    // hari ini.
    // FIX AUDIT (9 Des 2026, LOG-410): push utang bisa dimatikan dari
    // Pengaturan (debtPushEnabled, default true). Kalau mati, loop utang
    // dilewati — loop stok rendah tetap jalan (pengaturan terpisah).
    // FIX AUDIT (9 Des 2026, LOG-401): utang SUPPLIER ikut di-push.
    // FIX AUDIT (9 Des 2026, LOG-406): debtSent menghitung push yang
    // benar-benar terkirim (onDebtOverdue true hanya bila delivered > 0).
    const pushCutoff = witaTomorrowStartUtc(new Date());
    const debtWhere = {
      dueDate: { lt: pushCutoff },
      remainingDebt: { gt: 0 },
      status: { in: [DebtStatus.UNPAID, DebtStatus.PARTIAL, DebtStatus.OVERDUE] },
    };
    let debtSent = 0;
    const setting = await prisma.storeSetting.findFirst({ select: { debtPushEnabled: true } });
    const debtPushEnabled = setting?.debtPushEnabled ?? true;
    const DEBT_PAGE = 50;
    if (debtPushEnabled) {
      let debtSkip = 0;
      for (;;) {
        const page = await prisma.customerDebt.findMany({
          where: debtWhere,
          include: { customer: { select: { name: true } } },
          orderBy: { dueDate: 'asc' },
          take: DEBT_PAGE,
          skip: debtSkip,
        });
        if (page.length === 0) break;
        for (const d of page) {
          if (await this.onDebtOverdue(d.customer?.name ?? 'Pelanggan', Number(d.remainingDebt), d.id, d.debtNumber)) debtSent++;
        }
        debtSkip += page.length;
        if (page.length < DEBT_PAGE) break;
      }

      // Utang supplier (LOG-401): cermin loop piutang di atas.
      let supplierSkip = 0;
      for (;;) {
        const page = await prisma.supplierDebt.findMany({
          where: debtWhere,
          include: { supplier: { select: { name: true } } },
          orderBy: { dueDate: 'asc' },
          take: DEBT_PAGE,
          skip: supplierSkip,
        });
        if (page.length === 0) break;
        for (const d of page) {
          if (await this.onSupplierDebtOverdue(d.supplier?.name ?? 'Supplier', Number(d.remainingDebt), d.id, d.debtNumber)) debtSent++;
        }
        supplierSkip += page.length;
        if (page.length < DEBT_PAGE) break;
      }
    }

    let stockSent = 0;
    const STOCK_PAGE = 200;
    let stockSkip = 0;
    for (;;) {
      const page = await prisma.product.findMany({
        where: { isActive: true },
        select: { id: true, name: true, currentStock: true, minStock: true },
        orderBy: { name: 'asc' },
        take: STOCK_PAGE,
        skip: stockSkip,
      });
      if (page.length === 0) break;
      for (const p of page) {
        if (p.minStock > 0 && p.currentStock <= p.minStock) {
          if (await this.onLowStock(p.id, p.name, p.currentStock, p.minStock)) stockSent++;
        }
      }
      stockSkip += page.length;
      if (page.length < STOCK_PAGE) break;
    }
    return { debtSent, stockSent };
  }

  // ── email ringkasan utang jatuh tempo ─────────────
  // Dipanggil endpoint /api/notifications/check-overdue (cron harian
  // 08:00 WITA) setelah push. Satu email ringkasan per hari ke semua
  // penerima aktif — BUKAN satu email per utang.
  //
  // Jadwal pengingat (keputusan pemilik 23 Nov 2026): satu utang
  // mengingatkan 3x — tepat 3 hari, 1 minggu (7 hari), dan 1 bulan
  // (30 hari) SETELAH jatuh tempo. Jadwal ini bisa diubah SUPER_ADMIN
  // di Pengaturan → Notifikasi Utang (disimpan di StoreSetting
  // debtReminderDays, dipisah koma, maks 5 tonggak). Email dikirim pada
  // hari ketika ada utang yang mencapai salah satu tonggak itu;
  // FIX AUDIT (9 Des 2026, LOG-402): bila satu hari terlewat
  // (cron/SMTP gagal), pengingat itu DIKIRIM SUSULAN di hari berikut
  // (bukan hilang) — pemicu memakai "tonggak belum diingatkan" dari
  // DebtEmailLog, bukan kecocokan hari tepat.
  // Isinya ringkasan SEMUA utang yang sedang jatuh tempo + yang akan
  // jatuh tempo dalam N hari (debtEmailDaysBefore).
  // Dedup: tabel debt_email_logs — kalau hari ini (WITA) sudah ada
  // baris log, lewati. Kalau tidak ada utang yang mencapai tonggak,
  // tidak ada email sama sekali (inbox tidak di-spam).
  // UTANG SUPPLIER ikut diperiksa di sini — sebelumnya tidak pernah
  // ternotifikasi (celah yang ditemukan saat desain).

  // FIX (25 Nov 2026, koordinator — temuan ws-j2): WITA = UTC+8, bukan
  // +7 (itu WIB). Offset +7 membuat batas hari jatuh 23:00 WITA.
  // FIX AUDIT (9 Des 2026, LOG-403/416): hitungan hari WITA pindah ke
  // modul murni src/lib/pure/wita-days.ts (satu definisi, teruji).
  // Catatan LOG-416: witaTodayStart lama mengembalikan 00:00 UTC =
  // 08:00 WITA, bukan 00:00 WITA — pemicu manual sebelum jam 8 bisa
  // menggandakan email. Sekarang witaDayStartUtc yang benar.
  private static witaDayNumber(d: Date): number {
    return witaDayNumber(d);
  }

  /** Awal hari ini (WITA) sebagai Date UTC — batas dedup harian. */
  private static witaTodayStart(): Date {
    return witaDayStartUtc(new Date());
  }

  /** Uraikan "3,7,30" jadi [3, 7, 30]. Rusak/kosong -> default [3, 7, 30]. */
  static parseReminderDays(value?: string | null): number[] {
    const fallback = [3, 7, 30];
    if (!value) return fallback;
    const days = value
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= 365);
    const unique = [...new Set(days)].sort((a, b) => a - b);
    return unique.length > 0 ? unique : fallback;
  }

  /** Alamat dasar web dari env (domain baru tbmasdarutama.vercel.app). */
  private static appBaseUrl(): string {
    const raw = (process.env.NEXT_PUBLIC_APP_URL || "").replace(/\/$/, "");
    // Fallback domain BARU — JANGAN hardcode domain lama (masdarutama.tech).
    // NEXT_PUBLIC_APP_URL di Vercel wajib diganti ke domain baru + redeploy.
    return raw || "https://tbmasdarutama.vercel.app";
  }

  /**
   * Deep link aplikasi (skema tbmasdarutama://) untuk tombol "Buka di Aplikasi"
   * di email. Ini BUKAN URL web — skemanya tetap dan tidak memakai domain,
   * jadi tidak terpengaruh migrasi domain.
   */
  private static appDebtLink(kind: "customer" | "supplier"): string {
    return `tbmasdarutama://utang?jenis=${kind}`;
  }

  /** Ambil + kelompokkan semua utang terbuka (piutang + supplier). */
  static async getDebtDueSummary(): Promise<{
    settings: { debtEmailEnabled: boolean; reminderDays: number[]; daysBefore: number };
    customerOverdue: DebtDueEmailRow[];
    customerDueSoon: DebtDueEmailRow[];
    supplierOverdue: DebtDueEmailRow[];
    supplierDueSoon: DebtDueEmailRow[];
    triggeredCount: number;
    totalCustomerOverdue: number;
    totalSupplierOverdue: number;
  }> {
    const setting = await prisma.storeSetting.findFirst();
    const reminderDays = this.parseReminderDays(setting?.debtReminderDays);
    const daysBefore = setting?.debtEmailDaysBefore ?? 3;
    const enabled = setting?.debtEmailEnabled ?? true;
    const todayNum = this.witaDayNumber(new Date());

    const toRow = (name: string, ref: string, dueDate: Date, remaining: number): DebtDueEmailRow => ({
      name,
      ref,
      // FIX AUDIT (9 Des 2026, LOG-404): label tanggal WAJIB zona WITA
      // (Asia/Makassar) — dulu memakai zona server (UTC di Vercel),
      // jadi utang yang dibuat sebelum 08:00 WITA tampil 1 hari lebih awal
      // dari status "Jatuh tempo hari ini" di baris yang sama.
      dueDateLabel: witaDateLabel(dueDate),
      remaining,
      daysOverdue: todayNum - this.witaDayNumber(dueDate),
    });

    // FIX AUDIT (9 Des 2026, LOG-402): catch-up tonggak pengingat.
    // Dulu pemicu memakai kecocokan hari TEPAT (daysOverdue === 3/7/30):
    // satu hari cron/SMTP gagal = pengingat itu hilang selamanya.
    // Sekarang: satu utang "butuh diingatkan" bila tonggaknya saat ini
    // (tonggak terbesar <= daysOverdue) BELUM PERNAH diingatkan — dicek
    // dari DebtEmailLog: email ringkasan memuat SEMUA utang jatuh tempo,
    // jadi bila ada log terkirim (recipientCount > 0) pada hari WITA di
    // jendela tonggak itu [due+m, due+berikutnya), utang ini sudah
    // diingatkan untuk tonggak itu. Gagal kirim tidak menulis log
    // (sentCount === 0), jadi besoknya tetap memicu — retry alami.
    // Log gagal-klaim (recipientCount 0, LOG-407) juga tidak dihitung.
    const emailLogs = await prisma.debtEmailLog.findMany({
      where: {
        recipientCount: { gt: 0 },
        sentAt: { gte: new Date(Date.now() - 400 * 24 * 60 * 60 * 1000) },
      },
      select: { sentAt: true },
    });
    const emailedDayNumbers: Set<number> = new Set(
      emailLogs.map((l: { sentAt: Date }) => this.witaDayNumber(l.sentAt))
    );
    const needsReminder = (dueDate: Date, daysOverdue: number): boolean => {
      let current: number | undefined;
      for (const m of reminderDays) {
        if (m <= daysOverdue) current = m;
        else break;
      }
      if (current === undefined) return false;
      const next = reminderDays.find((m) => m > current);
      const dueDay = this.witaDayNumber(dueDate);
      const windowStart = dueDay + current;
      const windowEnd = next === undefined ? Number.POSITIVE_INFINITY : dueDay + next;
      for (const day of emailedDayNumbers) {
        if (day >= windowStart && day < windowEnd) return false;
      }
      return true;
    };

    const customerOverdue: DebtDueEmailRow[] = [];
    const customerDueSoon: DebtDueEmailRow[] = [];
    const overdueMeta: { dueDate: Date; daysOverdue: number }[] = [];
    const PAGE = 50;
    let skip = 0;
    for (;;) {
      const page = await prisma.customerDebt.findMany({
        where: { remainingDebt: { gt: 0 }, status: { in: [DebtStatus.UNPAID, DebtStatus.PARTIAL, DebtStatus.OVERDUE] } },
        include: { customer: { select: { name: true } }, sale: { select: { invoiceNumber: true } } },
        orderBy: { dueDate: "asc" },
        take: PAGE,
        skip,
      });
      if (page.length === 0) break;
      for (const d of page) {
        const row = toRow(d.customer?.name ?? "Pelanggan", d.sale?.invoiceNumber ?? d.debtNumber, d.dueDate, Number(d.remainingDebt));
        if (row.daysOverdue >= 0) {
          customerOverdue.push(row);
          overdueMeta.push({ dueDate: d.dueDate, daysOverdue: row.daysOverdue });
        } else if (-row.daysOverdue <= daysBefore) customerDueSoon.push(row);
      }
      skip += page.length;
      if (page.length < PAGE) break;
    }

    const supplierOverdue: DebtDueEmailRow[] = [];
    const supplierDueSoon: DebtDueEmailRow[] = [];
    skip = 0;
    for (;;) {
      const page = await prisma.supplierDebt.findMany({
        where: { remainingDebt: { gt: 0 }, status: { in: [DebtStatus.UNPAID, DebtStatus.PARTIAL, DebtStatus.OVERDUE] } },
        include: { supplier: { select: { name: true } }, purchase: { select: { poNumber: true } } },
        orderBy: { dueDate: "asc" },
        take: PAGE,
        skip,
      });
      if (page.length === 0) break;
      for (const d of page) {
        const row = toRow(d.supplier?.name ?? "Supplier", d.purchase?.poNumber ?? d.debtNumber, d.dueDate, Number(d.remainingDebt));
        if (row.daysOverdue >= 0) {
          supplierOverdue.push(row);
          overdueMeta.push({ dueDate: d.dueDate, daysOverdue: row.daysOverdue });
        } else if (-row.daysOverdue <= daysBefore) supplierDueSoon.push(row);
      }
      skip += page.length;
      if (page.length < PAGE) break;
    }

    const triggeredCount = overdueMeta.filter((m) =>
      needsReminder(m.dueDate, m.daysOverdue)
    ).length;

    return {
      settings: { debtEmailEnabled: enabled, reminderDays, daysBefore },
      customerOverdue,
      customerDueSoon,
      supplierOverdue,
      supplierDueSoon,
      triggeredCount,
      totalCustomerOverdue: customerOverdue.reduce((s, r) => s + r.remaining, 0),
      totalSupplierOverdue: supplierOverdue.reduce((s, r) => s + r.remaining, 0),
    };
  }

  /**
   * Kirim email ringkasan utang (cron harian). Return menjelaskan kenapa
   * tidak terkirim kalau sent=false — dipakai endpoint untuk log/respons.
   * Satu email per penerima (alamat penerima lain tidak saling terlihat).
   */
  static async sendDebtDueEmails(): Promise<{
    sent: boolean;
    reason: string;
    recipientCount: number;
    customerOverdue: number;
    customerDueSoon: number;
    supplierOverdue: number;
    supplierDueSoon: number;
    totalCustomerOverdue: number;
    totalSupplierOverdue: number;
    triggeredCount: number;
  }> {
    const empty = (reason: string) => ({
      sent: false,
      reason,
      recipientCount: 0,
      customerOverdue: 0,
      customerDueSoon: 0,
      supplierOverdue: 0,
      supplierDueSoon: 0,
      totalCustomerOverdue: 0,
      totalSupplierOverdue: 0,
      triggeredCount: 0,
    });
    try {
      const summary = await this.getDebtDueSummary();
      if (!summary.settings.debtEmailEnabled) return empty("disabled");
      if (summary.triggeredCount === 0) return empty("no-milestone");
      // Dedup harian (WITA): sudah terkirim hari ini -> lewati.
      const todayStart = this.witaTodayStart();
      const alreadySent = await prisma.debtEmailLog.findFirst({
        where: { sentAt: { gte: todayStart } },
        select: { id: true },
      });
      if (alreadySent) return empty("already-sent-today");

      const recipients = await prisma.debtNotificationRecipient.findMany({
        where: { isActive: true },
        orderBy: { createdAt: "asc" },
        select: { email: true },
      });
      if (recipients.length === 0) return empty("no-recipients");

      // FIX AUDIT (9 Des 2026, LOG-407): KLAIM dulu, kirim kemudian.
      // Baris log dibuat DENGAN id deterministik per hari WITA sebelum
      // email dikirim — pemicu bersamaan kedua mendapat P2002 dan
      // berhenti (bukan mengirim email ringkasan yang sama 2x). Dulu
      // cek-findFirst lalu create-setelah-kirim bisa lolos berdua.
      // Baris klaim (recipientCount 0) TIDAK dihitung sebagai "sudah
      // diingatkan" oleh catch-up LOG-402, jadi gagal kirim tetap bisa
      // dicoba lagi besok.
      const claimId = `debt-email:${this.witaDateString(new Date())}`;
      try {
        await prisma.debtEmailLog.create({
          data: {
            id: claimId,
            customerOverdue: 0,
            customerDueSoon: 0,
            supplierOverdue: 0,
            supplierDueSoon: 0,
            recipientCount: 0,
            totalCustomer: 0,
            totalSupplier: 0,
          },
        });
      } catch (err) {
        if (isUniqueViolation(err)) return empty("already-sent-today");
        throw err;
      }

      const baseUrl = this.appBaseUrl();
      // FIX AUDIT (9 Des 2026, LOG-404): label tanggal WITA.
      const dateLabel = witaDateLabel(new Date());
      const html = generateDebtDueEmail({
        dateLabel,
        customerOverdue: summary.customerOverdue,
        customerDueSoon: summary.customerDueSoon,
        supplierOverdue: summary.supplierOverdue,
        supplierDueSoon: summary.supplierDueSoon,
        totalCustomerOverdue: summary.totalCustomerOverdue,
        totalSupplierOverdue: summary.totalSupplierOverdue,
        customerDebtsUrl: `${baseUrl}/dashboard/customer-debts`,
        supplierDebtsUrl: `${baseUrl}/dashboard/supplier-debts`,
        customerDebtsAppUrl: this.appDebtLink("customer"),
        supplierDebtsAppUrl: this.appDebtLink("supplier"),
      });

      let sentCount = 0;
      for (const r of recipients) {
        const res = await sendEmail({
          to: r.email,
          subject: `Ringkasan Utang Jatuh Tempo — ${dateLabel} — TB Masdar Utama`,
          html,
        });
        if (res.success) sentCount++;
        else console.error("[DEBT_EMAIL_FAILED]", r.email, res.error);
      }
      if (sentCount === 0) return empty("send-failed");

      // Isi baris klaim (LOG-407) dengan angka sebenarnya.
      await prisma.debtEmailLog.update({
        where: { id: claimId },
        data: {
          customerOverdue: summary.customerOverdue.length,
          customerDueSoon: summary.customerDueSoon.length,
          supplierOverdue: summary.supplierOverdue.length,
          supplierDueSoon: summary.supplierDueSoon.length,
          recipientCount: sentCount,
          totalCustomer: summary.totalCustomerOverdue,
          totalSupplier: summary.totalSupplierOverdue,
        },
      });

      return {
        sent: true,
        reason: "ok",
        recipientCount: sentCount,
        customerOverdue: summary.customerOverdue.length,
        customerDueSoon: summary.customerDueSoon.length,
        supplierOverdue: summary.supplierOverdue.length,
        supplierDueSoon: summary.supplierDueSoon.length,
        totalCustomerOverdue: summary.totalCustomerOverdue,
        totalSupplierOverdue: summary.totalSupplierOverdue,
        triggeredCount: summary.triggeredCount,
      };
    } catch (error) {
      console.error("[DEBT_EMAIL_ERROR]", error);
      return empty("error");
    }
  }

  /**
   * Kirim email TES dari tab Pengaturan — ke semua penerima aktif (kalau
   * belum ada penerima, ke email SUPER_ADMIN yang menekan tombol).
   * Isi: ringkasan nyata saat ini; kalau kosong, satu baris contoh supaya
   * formatnya bisa dicek. TIDAK menulis DebtEmailLog (tes tidak boleh
   * memengaruhi dedup harian).
   */
  static async sendTestDebtEmail(adminEmail?: string): Promise<{ sent: boolean; recipientCount: number; error?: string }> {
    try {
      const summary = await this.getDebtDueSummary();
      const recipients = await prisma.debtNotificationRecipient.findMany({
        where: { isActive: true },
        orderBy: { createdAt: "asc" },
        select: { email: true },
      });
      const targets = recipients.map((r) => r.email);
      if (targets.length === 0 && adminEmail) targets.push(adminEmail);
      if (targets.length === 0) {
        return { sent: false, recipientCount: 0, error: "Belum ada penerima aktif. Tambahkan dulu email penerima, atau pastikan email akun Anda terisi." };
      }
      const baseUrl = this.appBaseUrl();
      // FIX AUDIT (9 Des 2026, LOG-404): label tanggal WITA.
      const dateLabel = witaDateLabel(new Date());
      const sampleRow = (name: string, ref: string): DebtDueEmailRow => ({
        name,
        ref,
        dueDateLabel: dateLabel,
        remaining: 1500000,
        daysOverdue: 3,
      });
      const hasData =
        summary.customerOverdue.length + summary.customerDueSoon.length + summary.supplierOverdue.length + summary.supplierDueSoon.length > 0;
      const html = generateDebtDueEmail({
        isTest: true,
        dateLabel,
        customerOverdue: hasData ? summary.customerOverdue : [sampleRow("CONTOH — Toko Maju Jaya", "INV/CONTOH-0001")],
        customerDueSoon: summary.customerDueSoon,
        supplierOverdue: hasData ? summary.supplierOverdue : [sampleRow("CONTOH — PT Semen Jaya", "PO/CONTOH-0001")],
        supplierDueSoon: summary.supplierDueSoon,
        totalCustomerOverdue: hasData ? summary.totalCustomerOverdue : 1500000,
        totalSupplierOverdue: hasData ? summary.totalSupplierOverdue : 1500000,
        customerDebtsUrl: `${baseUrl}/dashboard/customer-debts`,
        supplierDebtsUrl: `${baseUrl}/dashboard/supplier-debts`,
        customerDebtsAppUrl: this.appDebtLink("customer"),
        supplierDebtsAppUrl: this.appDebtLink("supplier"),
      });
      let sentCount = 0;
      for (const to of targets) {
        const res = await sendEmail({ to, subject: `[TES] Ringkasan Utang Jatuh Tempo — TB Masdar Utama`, html });
        if (res.success) sentCount++;
        else console.error("[DEBT_TEST_EMAIL_FAILED]", to, res.error);
      }
      if (sentCount === 0) {
        return { sent: false, recipientCount: 0, error: "Gagal mengirim email tes. Cek pengaturan SMTP (EMAIL_USER / EMAIL_PASSWORD) di Vercel dan log server." };
      }
      return { sent: true, recipientCount: sentCount };
    } catch (error) {
      console.error("[DEBT_TEST_EMAIL_ERROR]", error);
      return { sent: false, recipientCount: 0, error: "Gagal mengirim email tes." };
    }
  }
}

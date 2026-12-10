// DEAD CODE (audit 9 Des 2026, LOG-413): fungsi ini TIDAK PERNAH
// dipanggil dari mana pun di repo web — satu-satunya jalur push yang
// hidup adalah NotificationService.send. JANGAN dipakai (tanpa dedup).
// Dibiarkan (bukan dihapus) supaya impor lama tidak rusak.
import { NotificationService } from './services/notification.service';
import { NotificationType } from '@prisma/client';

export async function sendPushNotificationToAdmins(
  title: string,
  body: string,
  data?: Record<string, unknown>
) {
  await NotificationService.send({
    role: 'ADMIN',
    title,
    body,
    type: (data?.type as NotificationType) ?? 'SYSTEM_ALERT',
    screen: (data?.screen as string) ?? 'NotificationCenter',
    params: data?.params as Record<string, unknown>,
  });
}


// Lonceng notifikasi untuk layout/sidebar — badge jumlah belum dibaca dari
// GET /api/notifications?unread=true (bukan /api/notifications/count yang
// menghitung DO pending + hutang overdue, bukan notifikasi belum dibaca).
//
// SATU SUMBER HITUNGAN (batch 7 item 192 + temuan batch 1a): badge ini DAN
// header halaman /dashboard/notifications membaca angka yang sama — field
// `unreadCount` dari GET /api/notifications. Dulu keduanya mengambil dari
// endpoint yang sama tapi pada waktu yang berbeda: badge hanya refresh tiap
// 60 detik (polling), sementara halaman mengupdate angkanya sendiri setelah
// "Tandai Semua Dibaca" / "Hapus yang Dibaca" — jadi badge sempat tampil 11
// padahal header sudah "Semua sudah dibaca" (dan sebaliknya).
// Sekarang halaman notifikasi memanggil notifyNotificationsChanged() setiap
// kali selesai mengubah status notifikasi, dan hook ini langsung fetch ulang
// — polling 60 detik tinggal jadi jaring pengaman.

"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Bell } from "lucide-react";

let sharedFetch: Promise<number> | null = null;
let sharedCache: { at: number; count: number } | null = null;
let consecutiveFailures = 0;

/** Event yang disiarkan halaman notifikasi setelah mengubah status notifikasi. */
export const NOTIFICATIONS_CHANGED_EVENT = "masdar:notifications-changed";

/** Panggil ini setelah tandai-baca / hapus notifikasi supaya badge langsung sinkron. */
export function notifyNotificationsChanged() {
  // Batalkan cache bersama dulu — tanpa ini pendengar event fetch
  // ulang tetapi menerima angka basi dari cache 30 detik, sehingga
  // badge tidak berubah sesudah notifikasi ditandai dibaca.
  sharedCache = null;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED_EVENT));
  }
}

/**
 * FIX AUDIT (9 Des 2026, LOG-419): SATU sumber fetch bersama untuk SEMUA
 * instans hook (topbar + sidebar memakainya sekaligus — dulu masing-masing
 * polling sendiri = 2 request/menit). Hasil di-cache 30 detik dan request
 * yang sedang jalan dipakai bersama. Kalau fetch gagal berulang (3x),
 * badge DISEMBUNYIKAN (angka 0) supaya tidak menampilkan angka basi —
 * dulu catch kosong membiarkan badge lama tampil tanpa indikasi.
 */
const SHARED_CACHE_MS = 30_000;
const MAX_FAILURES_BEFORE_HIDE = 3;

async function fetchUnreadCountShared(): Promise<number> {
  const now = Date.now();
  if (sharedCache && now - sharedCache.at < SHARED_CACHE_MS) {
    return sharedCache.count;
  }
  if (!sharedFetch) {
    sharedFetch = (async () => {
      try {
        const res = await fetch("/api/notifications?unread=true&limit=1");
        const json = await res.json();
        if (!json.success) throw new Error("respons tidak sukses");
        consecutiveFailures = 0;
        const count = json.data?.unreadCount ?? 0;
        sharedCache = { at: Date.now(), count };
        return count;
      } catch {
        consecutiveFailures++;
        // Gagal berulang -> sembunyikan badge (angka basi menyesatkan).
        if (consecutiveFailures >= MAX_FAILURES_BEFORE_HIDE) {
          sharedCache = { at: Date.now(), count: 0 };
          return 0;
        }
        // Gagal sesekali -> pertahankan angka terakhir yang benar.
        return sharedCache?.count ?? 0;
      } finally {
        sharedFetch = null;
      }
    })();
  }
  return sharedFetch;
}

export function useUnreadCount(pollMs = 60000): number {
  const [count, setCount] = useState(0);
  useEffect(() => {
    let alive = true;
    const fetchCount = async () => {
      const next = await fetchUnreadCountShared();
      if (alive) setCount(next);
    };
    fetchCount();
    const t = setInterval(fetchCount, pollMs);
    // Refresh seketika saat halaman notifikasi mengubah status (tandai
    // dibaca / hapus yang dibaca) — jangan tunggu polling berikutnya.
    window.addEventListener(NOTIFICATIONS_CHANGED_EVENT, fetchCount);
    return () => {
      alive = false;
      clearInterval(t);
      window.removeEventListener(NOTIFICATIONS_CHANGED_EVENT, fetchCount);
    };
  }, [pollMs]);
  return count;
}

/** Lonceng lengkap (ikon + badge) untuk topbar.
    Mode gelap 26 Nov (WS-B gelap): pil kaca gelap (putih 10% + hairline
    putih 15% + blur), ikon stone-200, badge angka merah gelap solid
    #7F1D1D (red-900) — DIPERTAHANKAN, bukan merah terang: angka putih
    11px tebal di atas #7F1D1D kontrasnya ~10:1, sedangkan di atas
    #E5484D hanya ~3,9:1; ring putih 70% memisahkan badge dari panel
    gelap. Logika polling/klik TIDAK diubah. */
export function NotificationBell({ className = "" }: { className?: string }) {
  const unread = useUnreadCount();
  return (
    <Link
      href="/dashboard/notifications"
      className={`relative flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-white/10 shadow-sm backdrop-blur-md transition-colors hover:bg-white/[0.16] ${className}`}
      aria-label={`Notifikasi${unread > 0 ? `, ${unread} belum dibaca` : ""}`}
      title="Notifikasi"
    >
      <Bell className="h-5 w-5 text-stone-200" />
      {unread > 0 && (
        <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-900 text-white text-[11px] font-bold flex items-center justify-center ring-1 ring-white/70">
          {unread > 99 ? "99+" : unread}
        </span>
      )}
    </Link>
  );
}

/** Ikon lonceng ber-badge untuk dipakai sebagai ikon menu sidebar.
    Mode gelap 26 Nov (WS-B gelap): ikon 18px (selaras dengan ikon menu
    lain — wrapper di Sidebar juga memaksa 18px; warna ikon mengikuti
    warna teks menu: stone-300 biasa, #E5484D saat aktif), badge merah
    gelap solid #7F1D1D (red-900) + ring putih tipis — alasan sama
    seperti badge di topbar: angka putih paling terbaca di atas #7F1D1D. */
export function NotificationBellIcon() {
  const unread = useUnreadCount();
  return (
    <span className="relative inline-flex">
      <Bell className="h-[18px] w-[18px]" />
      {unread > 0 && (
        <span className="absolute -top-1.5 -right-1.5 min-w-[16px] h-4 px-0.5 rounded-full bg-red-900 text-white text-[10px] font-bold flex items-center justify-center ring-1 ring-white/70">
          {unread > 99 ? "99+" : unread}
        </span>
      )}
    </span>
  );
}

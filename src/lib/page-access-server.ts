import { getWebCookieSession } from "@/lib/utils/api";
import prisma from "@/lib/prisma";
import type { PageKey } from "@/lib/constants/page-access";

/**
 * Penegakan matriks "Akses Halaman" (PageAccess) di server.
 *
 * Sebelumnya matriks hanya ditegakkan PageGuard di browser + menu
 * sidebar: halaman yang dimatikan SUPER_ADMIN untuk suatu role tetap
 * bisa diakses datanya dengan memanggil server action/API-nya
 * langsung (mis. `pos` mati untuk KASIR, tapi action POS tetap
 * menerima kasir). Helper ini menutup jalur itu: action halaman
 * terlarang memanggil `checkPageAccessDenied()` sesudah gerbang
 * izin role-nya, dan halaman dashboard-nya dijaga layout server
 * (PageAccessServerGuard).
 *
 * Aturan yang dipertahankan:
 * - SUPER_ADMIN selalu lolos semua halaman (anti terkunci sendiri).
 * - Matriks ini untuk dashboard WEB. Sesi yang dikenai hanya sesi
 *   cookie NextAuth (web); pemanggil tanpa sesi web — API bot
 *   (kunci bot) dan APK (Bearer token mobile) — tidak diubah
 *   perilakunya di sini, gerbang izin role mereka sendiri yang
 *   menentukan. Karena itu sesi dibaca lewat getWebCookieSession(),
 *   bukan auth(): auth() punya fallback Bearer mobile, jadi sesi
 *   APK terlihat seperti sesi web dan ikut terblokir matriks
 *   (kasir APK kehilangan akses stok bila stock_opname dimatikan
 *   untuk KASIR di web).
 * - Tabel PageAccess masih kosong (matriks belum terinisialisasi):
 *   perilaku lama dipertahankan (diizinkan, sebatas gerbang role).
 *   Baris default tetap di-seed jalur lama (initializePageAccess)
 *   saat matriks pertama dibuka; sesudah ada baris, matriks berlaku
 *   penuh — termasuk baris (halaman, role) yang tidak ada dianggap
 *   tertutup, sama seperti PageGuard selama ini menafsirkannya.
 * - Gagal membaca matriks (DB error) = ditolak (fail-closed), sama
 *   seperti PageGuard yang tidak membuka halaman bila cek gagal.
 */

export function normalizePageAccessRole(role?: string | null): string {
  return (role || "").toUpperCase().replace(/[\s-]+/g, "_");
}

/**
 * Keputusan murni dari satu baris matriks, dipisah supaya bisa dites
 * tanpa DB/sesi.
 *
 * @param role role sesi web (sudah dinormalisasi atau belum)
 * @param rowEnabled nilai `enabled` baris (pageKey, role); null bila
 *   barisnya tidak ada
 * @param matrixInitialized false bila tabel PageAccess masih kosong
 */
export function decidePageAccess(
  role: string | null | undefined,
  rowEnabled: boolean | null,
  matrixInitialized: boolean
): boolean {
  const normalized = normalizePageAccessRole(role);
  if (normalized === "SUPER_ADMIN") return true;
  if (!matrixInitialized) return true;
  if (rowEnabled === null) return false;
  return rowEnabled;
}

/**
 * True bila sesi web saat ini boleh membuka halaman `pageKey`.
 * Tanpa sesi web (bot/APK/tanpa login) mengembalikan true: bukan
 * jalur dashboard web, dan gerbang auth/izin pemanggil yang
 * menentukan — helper ini tidak membuka apa pun yang sebelumnya
 * tertutup gerbang lain.
 */
export async function isPageAccessAllowedForWeb(pageKey: PageKey): Promise<boolean> {
  const session = await getWebCookieSession();
  if (!session?.user) return true;

  const role = normalizePageAccessRole(session.user.role);
  if (role === "SUPER_ADMIN") return true;

  try {
    const row = await prisma.pageAccess.findUnique({
      where: {
        pageKey_role: {
          pageKey,
          // Role sesi berasal dari DB (enum Role); nilai di luar enum
          // tidak akan menemukan baris dan jatuh ke cek inisialisasi.
          role: role as "ADMIN" | "KASIR",
        },
      },
      select: { enabled: true },
    });
    if (row) return decidePageAccess(role, row.enabled, true);

    const count = await prisma.pageAccess.count();
    return decidePageAccess(role, null, count > 0);
  } catch (error) {
    console.error("[PAGE_ACCESS_SERVER_CHECK_ERROR]", error);
    return false;
  }
}

/**
 * Bentuk penolakan untuk server action: kembalikan objek ini bila
 * halaman tertutup untuk role sesi web, null bila boleh lanjut.
 *
 *   const pageDenied = await checkPageAccessDenied("pos");
 *   if (pageDenied) return pageDenied;
 */
export async function checkPageAccessDenied(
  pageKey: PageKey
): Promise<{ success: false; error: string } | null> {
  const allowed = await isPageAccessAllowedForWeb(pageKey);
  if (allowed) return null;
  return {
    success: false,
    error: "Akses ke halaman ini belum dibuka oleh Superadmin untuk peran Anda.",
  };
}

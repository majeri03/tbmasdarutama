"use server";

import { resolveActionSession } from "@/lib/utils/api";
import prisma from "@/lib/prisma";
import { Role } from "@prisma/client";
import type { AuthSession } from "@/lib/utils/role";
import { revalidatePath } from "next/cache";
import { PAGE_KEYS } from "@/lib/constants/page-access";

/**
 * Initializes the default PageAccess matrix if it doesn't exist.
 * Sengaja TIDAK diekspor: fungsi yang diekspor dari file "use server"
 * menjadi endpoint publik, dan seed ini tidak boleh bisa dipicu
 * klien tanpa login. Hanya dipanggil dari dalam file ini setelah
 * sesi pemanggil terverifikasi.
 */
async function initializePageAccess() {
  try {
    const count = await prisma.pageAccess.count();
    if (count > 0) return;

    // Seed defaults (25 Nov 2026, item 184 — keputusan Jery).
    // Hanya jalan bila tabel masih kosong; DB yang sudah punya baris TIDAK
    // diubah di sini — nilai awal yang benar untuk DB lama diatur oleh
    // migrasi 20261125190000_page_access_defaults.
    const defaultAccess: { pageKey: string; role: Role; enabled: boolean }[] = [
      { pageKey: "pos", role: Role.ADMIN, enabled: true },
      { pageKey: "pos", role: Role.KASIR, enabled: true },
      { pageKey: "reports_settings", role: Role.ADMIN, enabled: true },
      { pageKey: "reports_settings", role: Role.KASIR, enabled: false },
      { pageKey: "po", role: Role.ADMIN, enabled: true },
      { pageKey: "po", role: Role.KASIR, enabled: false },
      { pageKey: "invoice_layout", role: Role.ADMIN, enabled: false },
      { pageKey: "invoice_layout", role: Role.KASIR, enabled: false },
      { pageKey: "stock_opname", role: Role.ADMIN, enabled: true },
      { pageKey: "stock_opname", role: Role.KASIR, enabled: false },
    ];

    await prisma.pageAccess.createMany({
      data: defaultAccess,
    });
    console.log("Initialized page access matrix with default values.");
  } catch (error) {
    console.error("[INITIALIZE_PAGE_ACCESS_ERROR]", error);
  }
}

/**
 * Reads the full PageAccess matrix (Only for SUPER_ADMIN).
 */
export async function getPageAccessMatrix(externalSession?: AuthSession | null) {
  try {
    // Sesi dibaca ulang dari header via resolveActionSession —
    // externalSession tidak dipercaya (12 Des 2026, lihat utils/api.ts).
    const session = await resolveActionSession(externalSession);
    const role = (session?.user?.role || "").toUpperCase().replace(/[\s-]+/g, "_");
    if (!session?.user || role !== "SUPER_ADMIN") {
      return { success: false, error: "Unauthorized. Hanya SUPER_ADMIN yang diizinkan." };
    }

    await initializePageAccess();

    const data = await prisma.pageAccess.findMany({
      orderBy: [{ pageKey: "asc" }, { role: "asc" }],
    });

    return { success: true, data };
  } catch (error) {
    console.error("[GET_PAGE_ACCESS_MATRIX_ERROR]", error);
    return { success: false, error: "Gagal mengambil matriks akses halaman." };
  }
}

/**
 * Updates a specific PageAccess rule (Only for SUPER_ADMIN).
 */
export async function updatePageAccess(pageKey: string, role: Role, enabled: boolean, externalSession?: AuthSession | null) {
  try {
    // Sesi dibaca ulang dari header via resolveActionSession —
    // externalSession tidak dipercaya (12 Des 2026, lihat utils/api.ts).
    const session = await resolveActionSession(externalSession);
    const userRole = (session?.user?.role || "").toUpperCase().replace(/[\s-]+/g, "_");
    if (!session?.user || userRole !== "SUPER_ADMIN") {
      return { success: false, error: "Unauthorized. Hanya SUPER_ADMIN yang diizinkan." };
    }

    const updated = await prisma.pageAccess.upsert({
      where: {
        pageKey_role: { pageKey, role },
      },
      update: {
        enabled,
        updatedBy: session.user.name || session.user.email,
        updatedAt: new Date(),
      },
      create: {
        pageKey,
        role,
        enabled,
        updatedBy: session.user.name || session.user.email,
        updatedAt: new Date(),
      },
    });

    revalidatePath("/dashboard/page-access");
    return { success: true, data: updated };
  } catch (error) {
    console.error("[UPDATE_PAGE_ACCESS_ERROR]", error);
    return { success: false, error: "Gagal memperbarui akses halaman." };
  }
}

/**
 * Returns allowed page keys for the current user's role.
 * Role dibaca dari sesi terverifikasi server, BUKAN parameter:
 * dulu fungsi ini menerima role dari pemanggil, sehingga klien tanpa
 * login bisa meminta daftar halaman role mana pun (termasuk
 * SUPER_ADMIN) langsung ke server action. Argumen tambahan dari
 * klien sekarang diabaikan; tanpa sesi hasilnya daftar kosong.
 */
export async function getAllowedPagesForRole(): Promise<string[]> {
  try {
    const session = await resolveActionSession();
    if (!session?.user) return [];
    const role = (session.user.role || "") as Role;
    const normalizedRole = (role as string || "").toUpperCase().replace(/[\s-]+/g, "_");
    if (normalizedRole === "SUPER_ADMIN") {
      // Superadmin has absolute access to all pages
      return PAGE_KEYS.map((p) => p.key);
    }

    await initializePageAccess();

    const allowed = await prisma.pageAccess.findMany({
      where: {
        role: normalizedRole as Role,
        enabled: true,
      },
      select: {
        pageKey: true,
      },
    });

    return allowed.map((a) => a.pageKey);
  } catch (error) {
    // FIX AUDIT (9 Des 2026, LOG-509): dulu mengembalikan [] seolah
    // role itu tidak punya akses — bila DB gagal, UI matriks akses
    // tampil kosong dan tidak bisa dibedakan dari "belum ada
    // konfigurasi". Sekarang lempar supaya pemanggil (route) menjawab
    // 500 yang jelas, bukan daftar kosong yang menyesatkan.
    console.error("[GET_ALLOWED_PAGES_ERROR]", error);
    throw error;
  }
}

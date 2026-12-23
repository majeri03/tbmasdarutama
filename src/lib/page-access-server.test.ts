import { describe, it, expect, vi, beforeEach } from "vitest";

// Penegakan matriks Akses Halaman di server: halaman yang dimatikan
// SUPER_ADMIN untuk suatu role harus tertutup juga di action/API,
// bukan hanya disembunyikan PageGuard. Matriks ini hanya untuk
// dashboard web, jadi sesi yang dibaca sesi cookie web saja
// (getWebCookieSession): auth() tidak cukup karena punya fallback
// Bearer mobile, sehingga sesi APK kasir terlihat seperti sesi web
// dan ikut terblokir matriks. Tanpa sesi web (bot/APK Bearer) helper
// tidak mengubah perilaku — gerbang izin role jalur itu yang
// menentukan.

const authMock = vi.fn();
const webSessionMock = vi.fn();
const findUniqueMock = vi.fn();
const countMock = vi.fn();

vi.mock("@/lib/auth", () => ({ auth: (...args: unknown[]) => authMock(...args) }));
vi.mock("@/lib/utils/api", () => ({
  getWebCookieSession: (...args: unknown[]) => webSessionMock(...args),
}));
vi.mock("@/lib/prisma", () => ({
  default: {
    pageAccess: {
      findUnique: (...args: unknown[]) => findUniqueMock(...args),
      count: (...args: unknown[]) => countMock(...args),
    },
  },
}));

import {
  decidePageAccess,
  isPageAccessAllowedForWeb,
  checkPageAccessDenied,
} from "@/lib/page-access-server";

function sessionAs(role: string) {
  return { user: { id: "u1", email: "tes@toko.id", name: "Tes", role } };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("decidePageAccess (keputusan murni)", () => {
  it("SUPER_ADMIN selalu lolos, walau barisnya mati / tidak ada", () => {
    expect(decidePageAccess("SUPER_ADMIN", false, true)).toBe(true);
    expect(decidePageAccess("SUPER_ADMIN", null, true)).toBe(true);
    expect(decidePageAccess("super admin", false, true)).toBe(true);
  });

  it("baris enabled menentukan untuk ADMIN/KASIR", () => {
    expect(decidePageAccess("KASIR", true, true)).toBe(true);
    expect(decidePageAccess("KASIR", false, true)).toBe(false);
    expect(decidePageAccess("ADMIN", false, true)).toBe(false);
  });

  it("baris tidak ada + matriks sudah terinisialisasi = tertutup (sama seperti PageGuard)", () => {
    expect(decidePageAccess("KASIR", null, true)).toBe(false);
  });

  it("matriks belum terinisialisasi = perilaku lama (diizinkan sebatas gerbang role)", () => {
    expect(decidePageAccess("KASIR", null, false)).toBe(true);
    expect(decidePageAccess("ADMIN", null, false)).toBe(true);
  });
});

describe("isPageAccessAllowedForWeb", () => {
  it("pos dimatikan untuk KASIR -> ditolak", async () => {
    webSessionMock.mockResolvedValue(sessionAs("KASIR"));
    findUniqueMock.mockResolvedValue({ enabled: false });
    await expect(isPageAccessAllowedForWeb("pos")).resolves.toBe(false);
    expect(findUniqueMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { pageKey_role: { pageKey: "pos", role: "KASIR" } },
      })
    );
  });

  it("pos menyala untuk KASIR (default) -> diizinkan, hak baca kasir tidak berubah", async () => {
    webSessionMock.mockResolvedValue(sessionAs("KASIR"));
    findUniqueMock.mockResolvedValue({ enabled: true });
    await expect(isPageAccessAllowedForWeb("pos")).resolves.toBe(true);
  });

  it("reports_settings dimatikan untuk ADMIN -> ditolak", async () => {
    webSessionMock.mockResolvedValue(sessionAs("ADMIN"));
    findUniqueMock.mockResolvedValue({ enabled: false });
    await expect(isPageAccessAllowedForWeb("reports_settings")).resolves.toBe(false);
  });

  it("SUPER_ADMIN tidak pernah terkunci dan tidak perlu query matriks", async () => {
    webSessionMock.mockResolvedValue(sessionAs("SUPER_ADMIN"));
    await expect(isPageAccessAllowedForWeb("po")).resolves.toBe(true);
    expect(findUniqueMock).not.toHaveBeenCalled();
  });

  it("tanpa sesi web (bot/APK Bearer) -> tidak diubah helper ini", async () => {
    authMock.mockResolvedValue(null);
    webSessionMock.mockResolvedValue(null);
    await expect(isPageAccessAllowedForWeb("stock_opname")).resolves.toBe(true);
    expect(findUniqueMock).not.toHaveBeenCalled();
  });

  it("APK kasir via Bearer tidak terblokir matriks web, walau stock_opname mati untuk KASIR di web", async () => {
    // auth() punya fallback Bearer: permintaan APK terlihat seperti
    // sesi kasir. Sesi cookie web tidak ada (ada header Bearer).
    authMock.mockResolvedValue(sessionAs("KASIR"));
    webSessionMock.mockResolvedValue(null);
    findUniqueMock.mockResolvedValue({ enabled: false });
    await expect(isPageAccessAllowedForWeb("stock_opname")).resolves.toBe(true);
    await expect(checkPageAccessDenied("stock_opname")).resolves.toBeNull();
    expect(findUniqueMock).not.toHaveBeenCalled();
  });

  it("tabel matriks kosong -> perilaku lama dipertahankan", async () => {
    webSessionMock.mockResolvedValue(sessionAs("KASIR"));
    findUniqueMock.mockResolvedValue(null);
    countMock.mockResolvedValue(0);
    await expect(isPageAccessAllowedForWeb("pos")).resolves.toBe(true);
  });

  it("baris tidak ada tapi matriks sudah ada isinya -> tertutup", async () => {
    webSessionMock.mockResolvedValue(sessionAs("ADMIN"));
    findUniqueMock.mockResolvedValue(null);
    countMock.mockResolvedValue(10);
    await expect(isPageAccessAllowedForWeb("invoice_layout")).resolves.toBe(false);
  });

  it("DB error -> fail-closed (ditolak), bukan diam-diam dibuka", async () => {
    webSessionMock.mockResolvedValue(sessionAs("ADMIN"));
    findUniqueMock.mockRejectedValue(new Error("db down"));
    await expect(isPageAccessAllowedForWeb("po")).resolves.toBe(false);
  });
});

describe("checkPageAccessDenied (bentuk penolakan action)", () => {
  it("halaman tertutup -> objek { success: false, error }", async () => {
    webSessionMock.mockResolvedValue(sessionAs("KASIR"));
    findUniqueMock.mockResolvedValue({ enabled: false });
    const denied = await checkPageAccessDenied("pos");
    expect(denied?.success).toBe(false);
    expect(denied?.error).toContain("Superadmin");
  });

  it("halaman terbuka -> null (action lanjut seperti biasa)", async () => {
    webSessionMock.mockResolvedValue(sessionAs("ADMIN"));
    findUniqueMock.mockResolvedValue({ enabled: true });
    await expect(checkPageAccessDenied("po")).resolves.toBeNull();
  });
});

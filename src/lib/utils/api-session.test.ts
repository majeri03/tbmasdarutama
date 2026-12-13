import { describe, it, expect, vi, beforeEach } from "vitest";

// api.ts mengimpor Prisma client (belum ter-generate di sandbox ini),
// NextAuth, dan next/headers — di-mock mengikuti pola bot-actor.test.ts
// supaya yang diuji murni perilaku resolveActionSession: argumen sesi
// dari pemanggil TIDAK boleh dipercaya (12 Des 2026, lubang
// externalSession — server action bisa dipanggil klien langsung dengan
// sesi palsu ber-role SUPER_ADMIN).
vi.mock("@prisma/client", () => ({}));
vi.mock("next-auth", () => ({}));
vi.mock("next/server", () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({
      body,
      status: init?.status ?? 200,
    }),
  },
}));

const authMock = vi.fn();
vi.mock("@/lib/auth", () => ({ auth: (...args: unknown[]) => authMock(...args) }));

const headersMock = vi.fn();
vi.mock("next/headers", () => ({
  headers: (...args: unknown[]) => headersMock(...args),
}));

const verifyMobileTokenMock = vi.fn();
vi.mock("@/lib/utils/jwt", () => ({
  verifyMobileToken: (...args: unknown[]) => verifyMobileTokenMock(...args),
}));

import { resolveActionSession } from "./api";
import { hasPermission } from "./role";

const KASIR_SESSION = {
  user: { id: "kasir-1", email: "kasir@toko.id", name: "Kasir", role: "KASIR" },
};
const FAKE_SUPER_ADMIN = {
  user: { id: "penyerang", email: "x@x.id", name: "Palsu", role: "SUPER_ADMIN" },
};

function headersWith(map: Record<string, string>) {
  return { get: (name: string) => map[name.toLowerCase()] ?? null };
}

describe("resolveActionSession (tutup lubang externalSession, 12 Des 2026)", () => {
  beforeEach(() => {
    authMock.mockReset();
    headersMock.mockReset();
    verifyMobileTokenMock.mockReset();
    headersMock.mockResolvedValue(headersWith({}));
  });

  it("mengabaikan externalSession palsu SUPER_ADMIN, mengembalikan sesi asli KASIR", async () => {
    authMock.mockResolvedValue(KASIR_SESSION);
    const session = await resolveActionSession(FAKE_SUPER_ADMIN);
    expect(session?.user.id).toBe("kasir-1");
    expect(session?.user.role).toBe("KASIR");
    // Gerbang yang dulu bisa dilewati sesi palsu sekarang tertutup.
    expect(hasPermission(session, "ADJUST_STOCK")).toBe(false);
    expect(hasPermission(session, "CONFIRM_DELIVERY_ORDER")).toBe(false);
  });

  it("tanpa sesi asli -> null walau externalSession palsu diberikan (fail-closed)", async () => {
    authMock.mockResolvedValue(null);
    await expect(resolveActionSession(FAKE_SUPER_ADMIN)).resolves.toBeNull();
  });

  it("Bearer mobile terverifikasi tetap bekerja dan mengalahkan sesi palsu", async () => {
    authMock.mockResolvedValue(null);
    headersMock.mockResolvedValue(
      headersWith({ authorization: "Bearer token-mobile" })
    );
    verifyMobileTokenMock.mockResolvedValue({
      id: "kasir-2",
      email: "kasir2@toko.id",
      name: "Kasir Mobile",
      role: "KASIR",
      avatarUrl: null,
    });
    const session = await resolveActionSession(FAKE_SUPER_ADMIN);
    expect(verifyMobileTokenMock).toHaveBeenCalledWith("token-mobile");
    expect(session?.user.id).toBe("kasir-2");
    expect(session?.user.role).toBe("KASIR");
  });
});

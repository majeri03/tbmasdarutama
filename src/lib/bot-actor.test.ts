import { describe, it, expect, vi, beforeEach } from "vitest";

// bot-auth.ts mengimpor Prisma client (belum ter-generate di sandbox
// ini) dan NextResponse — di-mock supaya test resolusi actor jalan
// tanpa DB. Yang diuji adalah getBotActorUserId itu sendiri, dengan
// fake prisma.user.findFirst.
vi.mock("@prisma/client", () => ({ Prisma: {} }));
vi.mock("next/server", () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({
      body,
      status: init?.status ?? 200,
    }),
  },
}));

const findFirstMock = vi.fn();

vi.mock("@/lib/prisma", () => ({
  default: { user: { findFirst: (...args: unknown[]) => findFirstMock(...args) } },
}));

import { getBotActorUserId, BOT_SYSTEM_USER_EMAIL } from "./bot-auth";

describe("getBotActorUserId (WEB-LOG-07)", () => {
  beforeEach(() => {
    findFirstMock.mockReset();
  });

  it("mengembalikan id akun sistem BOT", async () => {
    findFirstMock.mockResolvedValue({ id: "bot-system-user" });
    await expect(getBotActorUserId()).resolves.toBe("bot-system-user");
    expect(findFirstMock).toHaveBeenCalledWith({
      where: { isSystem: true, email: BOT_SYSTEM_USER_EMAIL },
      select: { id: true },
    });
  });

  it("TIDAK jatuh kembali ke SUPER_ADMIN manusia bila akun sistem belum ada", async () => {
    // Fake DB punya SUPER_ADMIN manusia aktif, tapi tidak punya akun
    // sistem — findFirst dengan where isSystem tetap mengembalikan null.
    findFirstMock.mockImplementation(async (args: {
      where: { isSystem?: boolean };
    }) => (args.where.isSystem ? null : { id: "human-admin-id" }));
    await expect(getBotActorUserId()).resolves.toBeNull();
  });

  it("DB error -> null (fail-closed, bukan actor sembarang)", async () => {
    findFirstMock.mockRejectedValue(new Error("DB down"));
    await expect(getBotActorUserId()).resolves.toBeNull();
  });
});

import { describe, it, expect, vi } from "vitest";

// verifyEmailOtp adalah server action dengan banyak dependensi (auth,
// Turnstile, rate limit, email) — di sini yang diuji HANYA helper
// atomik recordWrongOtpAttempt, dengan semua dependensi modul di-mock.
vi.mock("@/lib/prisma", () => ({ default: {} }));
vi.mock("next/headers", () => ({ headers: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/utils/rate-limit", () => ({
  getClientIp: vi.fn(),
  isRateLimited: vi.fn(),
  recordRateLimitHit: vi.fn(),
}));
vi.mock("@/lib/services/email-verification.service", () => ({
  hashOtp: (code: string) => `hash:${code}`,
  sendVerificationOtp: vi.fn(),
  OTP_MAX_ATTEMPTS: 5,
}));
vi.mock("@/lib/utils/turnstile", () => ({
  verifyTurnstileToken: vi.fn(),
  TURNSTILE_ERROR_MESSAGE: "turnstile",
}));

import { recordWrongOtpAttempt } from "./email-verification.actions";

/** Fake token store yang memodelkan updateMany ATOMIK: cek syarat +
 *  increment dalam satu langkah sinkron (seperti satu statement SQL),
 *  dengan yield sesudah tulis supaya panggilan bersamaan benar-benar
 *  bersaing. */
function makeTokenStore(initialAttempts: number) {
  let attempts = initialAttempts;
  let deleted = false;
  return {
    get attempts() {
      return attempts;
    },
    get deleted() {
      return deleted;
    },
    client: {
      emailVerificationToken: {
        updateMany: vi.fn(
          async (args: { where: { attempts: { lt: number } } }) => {
            const ok = !deleted && attempts < args.where.attempts.lt;
            if (ok) attempts += 1;
            await Promise.resolve(); // yield — pemanggil lain ikut antre
            return { count: ok ? 1 : 0 };
          }
        ),
        findUnique: vi.fn(async () => (deleted ? null : { attempts })),
        delete: vi.fn(async () => {
          deleted = true;
          return {};
        }),
      },
    },
  };
}

describe("recordWrongOtpAttempt (Round 2 P5f, WEB-SEC-09)", () => {
  it("5 tebakan salah menghabiskan jatah dan menghapus token", async () => {
    const store = makeTokenStore(0);
    for (let i = 0; i < 4; i++) {
      await expect(
        recordWrongOtpAttempt(store.client as never, "tok-1")
      ).resolves.toBe("counted");
      expect(store.deleted).toBe(false);
    }
    await expect(
      recordWrongOtpAttempt(store.client as never, "tok-1")
    ).resolves.toBe("counted");
    expect(store.attempts).toBe(5);
    expect(store.deleted).toBe(true); // mencapai MAX -> token dihapus
    await expect(
      recordWrongOtpAttempt(store.client as never, "tok-1")
    ).resolves.toBe("exhausted");
  });

  it("3 tebakan BERSAMAAN dengan sisa 1 slot -> hanya 1 yang dihitung", async () => {
    const store = makeTokenStore(4);
    const results = await Promise.all([
      recordWrongOtpAttempt(store.client as never, "tok-1"),
      recordWrongOtpAttempt(store.client as never, "tok-1"),
      recordWrongOtpAttempt(store.client as never, "tok-1"),
    ]);
    expect(results.filter((r) => r === "counted")).toHaveLength(1);
    expect(results.filter((r) => r === "exhausted")).toHaveLength(2);
    expect(store.attempts).toBe(5); // TIDAK PERNAH melebihi MAX
  });
});

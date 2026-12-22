import { describe, it, expect, vi, beforeEach } from "vitest";

// Regresi dua celah:
// 1. Parameter klien { skipTurnstile: true } dulu bisa dikirim langsung
//    ke server action untuk mematikan gerbang Turnstile. Sekarang
//    action publik tidak menerima parameter itu; hanya route API APK
//    (server-side) yang memanggil fungsi inti dengan skipTurnstile.
// 2. Tebakan OTP bersamaan dulu melewati batas 5x karena kode
//    dibandingkan sebelum slot percobaan diklaim. Sekarang slot
//    diklaim atomik SEBELUM kode dibandingkan.
//
// DB dimodelkan fake store: updateMany bersyarat melakukan cek +
// increment dalam satu langkah sinkron (seperti satu statement SQL),
// dengan yield sesudah tulis supaya panggilan bersamaan benar-benar
// bersaing.

const state = vi.hoisted(() => ({
  turnstileOk: true,
  user: null as null | { id: string; isActive: boolean },
  token: null as null | {
    id: string;
    otpHash: string;
    attempts: number;
    expiresAt: Date;
    deleted: boolean;
  },
  activated: false,
}));

vi.mock("@/lib/prisma", () => ({
  default: {
    user: {
      findUnique: vi.fn(async () => state.user),
    },
    emailVerificationToken: {
      findFirst: vi.fn(async () =>
        state.token && !state.token.deleted ? state.token : null
      ),
      updateMany: vi.fn(
        async (args: { where: { attempts: { lt: number } } }) => {
          const t = state.token;
          const ok = !!t && !t.deleted && t.attempts < args.where.attempts.lt;
          if (ok && t) t.attempts += 1;
          await Promise.resolve(); // yield — pemanggil lain ikut antre
          return { count: ok ? 1 : 0 };
        }
      ),
      findUnique: vi.fn(async () =>
        state.token && !state.token.deleted
          ? { attempts: state.token.attempts }
          : null
      ),
      deleteMany: vi.fn(async () => {
        if (state.token) state.token.deleted = true;
        return { count: 1 };
      }),
      delete: vi.fn(async () => {
        if (!state.token || state.token.deleted) throw new Error("P2025");
        state.token.deleted = true;
        return {};
      }),
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    $transaction: vi.fn(async (cb: (tx: any) => Promise<void>) => {
      await cb({
        emailVerificationToken: {
          delete: async () => {
            if (!state.token || state.token.deleted) throw new Error("P2025");
            state.token.deleted = true;
          },
        },
        user: {
          update: async () => {
            state.activated = true;
            if (state.user) state.user.isActive = true;
          },
        },
      });
    }),
  },
}));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/utils/rate-limit", () => ({
  getClientIp: vi.fn(() => "1.2.3.4"),
  claimRateLimitSlot: vi.fn(async () => true),
  isRateLimited: vi.fn(async () => false),
  recordRateLimitHit: vi.fn(async () => {}),
}));
vi.mock("@/lib/services/email-verification.service", () => ({
  hashOtp: (code: string) => `hash:${code}`,
  sendVerificationOtp: vi.fn(async () => ({ success: true })),
  OTP_MAX_ATTEMPTS: 5,
}));
vi.mock("@/lib/utils/turnstile", () => ({
  verifyTurnstileToken: vi.fn(async () => state.turnstileOk),
  TURNSTILE_ERROR_MESSAGE: "turnstile-gagal",
}));

import { verifyEmailOtp, resendVerificationOtp } from "./email-verification.actions";
import {
  verifyEmailOtpCore,
  claimOtpAttempt,
} from "@/lib/services/email-verification-core";
import { verifyTurnstileToken } from "@/lib/utils/turnstile";

const EMAIL = "kasir@contoh.id";
const CORRECT = "123456";
const WRONG = "999999";
const GENERIC = "Kode tidak valid atau sudah kedaluwarsa";

function seed(attempts = 0) {
  state.turnstileOk = true;
  state.user = { id: "user-1", isActive: false };
  state.token = {
    id: "tok-1",
    otpHash: `hash:${CORRECT}`,
    attempts,
    expiresAt: new Date(Date.now() + 15 * 60 * 1000),
    deleted: false,
  };
  state.activated = false;
  vi.mocked(verifyTurnstileToken).mockClear();
}

beforeEach(() => seed());

describe("claimOtpAttempt atomik", () => {
  it("3 klaim BERSAMAAN dengan sisa 1 slot -> hanya 1 yang dihitung", async () => {
    seed(4);
    const prisma = (await import("@/lib/prisma")).default;
    const results = await Promise.all([
      claimOtpAttempt(prisma as never, "tok-1"),
      claimOtpAttempt(prisma as never, "tok-1"),
      claimOtpAttempt(prisma as never, "tok-1"),
    ]);
    expect(results.filter((r) => r === "counted")).toHaveLength(1);
    expect(results.filter((r) => r === "exhausted")).toHaveLength(2);
    expect(state.token?.attempts).toBe(5); // TIDAK PERNAH melebihi MAX
  });
});

describe("verifyEmailOtp: batas percobaan", () => {
  it("kode benar dalam jatah mengaktifkan akun, token sekali pakai", async () => {
    const res = await verifyEmailOtp(EMAIL, CORRECT, "token-turnstile");
    expect(res.success).toBe(true);
    expect(state.activated).toBe(true);
    expect(state.token?.deleted).toBe(true);
    // Pemakaian kedua ditolak.
    state.user = { id: "user-1", isActive: false };
    const again = await verifyEmailOtp(EMAIL, CORRECT, "token-turnstile");
    expect(again).toEqual({ success: false, error: GENERIC });
  });

  it("20 tebakan salah BERSAMAAN berhenti di batas 5 dan token terkunci", async () => {
    const results = await Promise.all(
      Array.from({ length: 20 }, () =>
        verifyEmailOtp(EMAIL, WRONG, "token-turnstile")
      )
    );
    expect(results.every((r) => !r.success && r.error === GENERIC)).toBe(true);
    expect(state.token?.attempts).toBe(5);
    expect(state.token?.deleted).toBe(true);
    expect(state.activated).toBe(false);
  });

  it("kode BENAR sesudah jatah habis tetap ditolak (tidak dievaluasi)", async () => {
    seed(5);
    const res = await verifyEmailOtp(EMAIL, CORRECT, "token-turnstile");
    expect(res).toEqual({ success: false, error: GENERIC });
    expect(state.activated).toBe(false);
  });

  it("gelombang bersamaan berisi kode benar: paling banyak 5 dievaluasi, aktivasi maks 1x", async () => {
    seed(4); // sisa 1 slot
    const calls = [
      ...Array.from({ length: 9 }, () =>
        verifyEmailOtp(EMAIL, WRONG, "token-turnstile")
      ),
      verifyEmailOtp(EMAIL, CORRECT, "token-turnstile"),
    ];
    const results = await Promise.all(calls);
    expect(state.token?.attempts).toBe(5); // hanya 1 slot terpakai
    expect(results.filter((r) => r.success).length).toBeLessThanOrEqual(1);
    if (!state.activated) {
      // Kode benar kebagian antre di luar slot: tidak dievaluasi.
      expect(results.every((r) => !r.success)).toBe(true);
    }
  });

  it("5x salah berurutan mengunci token, kode benar sesudahnya ditolak", async () => {
    for (let i = 0; i < 5; i++) {
      const res = await verifyEmailOtp(EMAIL, WRONG, "token-turnstile");
      expect(res).toEqual({ success: false, error: GENERIC });
    }
    expect(state.token?.deleted).toBe(true);
    const res = await verifyEmailOtp(EMAIL, CORRECT, "token-turnstile");
    expect(res).toEqual({ success: false, error: GENERIC });
    expect(state.activated).toBe(false);
  });

  it("email tidak terdaftar dan kode salah menjawab pesan yang sama", async () => {
    const wrong = await verifyEmailOtp(EMAIL, WRONG, "token-turnstile");
    state.user = null;
    const unknown = await verifyEmailOtp("tidakada@contoh.id", WRONG, "token-turnstile");
    expect(unknown).toEqual(wrong);
    expect(unknown).toEqual({ success: false, error: GENERIC });
  });
});

describe("parameter klien tidak melewati gerbang Turnstile", () => {
  it("verifyEmailOtp dengan argumen { skipTurnstile: true } tetap dicek Turnstile", async () => {
    state.turnstileOk = false;
    // Klien jahat mengirim argumen ke-4 seperti pola lama.
    const res = await (
      verifyEmailOtp as (...args: unknown[]) => Promise<{ success: boolean; error?: string }>
    )(EMAIL, CORRECT, undefined, { skipTurnstile: true });
    expect(verifyTurnstileToken).toHaveBeenCalled();
    expect(res).toEqual({ success: false, error: "turnstile-gagal" });
    expect(state.activated).toBe(false);
  });

  it("resendVerificationOtp dengan argumen { skipTurnstile: true } tetap dicek Turnstile", async () => {
    state.turnstileOk = false;
    const res = await (
      resendVerificationOtp as (...args: unknown[]) => Promise<{ success: boolean; error?: string }>
    )(EMAIL, undefined, { skipTurnstile: true });
    expect(verifyTurnstileToken).toHaveBeenCalled();
    expect(res).toEqual({ success: false, error: "turnstile-gagal" });
  });

  it("jalur internal server (route APK) tetap jalan dengan skipTurnstile", async () => {
    state.turnstileOk = false; // APK tidak mengirim token Turnstile
    const res = await verifyEmailOtpCore(EMAIL, CORRECT, undefined, {
      skipTurnstile: true,
    });
    expect(res.success).toBe(true);
    expect(state.activated).toBe(true);
  });

  it("resend: email terdaftar dan tidak terdaftar menjawab sama", async () => {
    const known = await resendVerificationOtp(EMAIL, "token-turnstile");
    state.user = null;
    const unknown = await resendVerificationOtp("tidakada@contoh.id", "token-turnstile");
    expect(unknown).toEqual(known);
    expect(known.success).toBe(true);
  });
});

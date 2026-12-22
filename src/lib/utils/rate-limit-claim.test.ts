import { describe, it, expect, vi, beforeEach } from "vitest";

// claimRateLimitSlot harus atomik: gelombang kiriman bersamaan tidak
// boleh lolos berbarengan melewati batas (pola cek-lalu-catat lama
// bisa dilewati request paralel). Fake store memodelkan updateMany
// bersyarat sebagai cek + tulis dalam satu langkah sinkron.

const state = vi.hoisted(() => ({
  row: null as null | { key: string; count: number; windowStart: Date },
}));

vi.mock("@/lib/prisma", () => ({
  default: {
    rateLimit: {
      updateMany: vi.fn(
        async (args: {
          where: {
            count?: { lt: number };
            windowStart?: { gt?: Date; lte?: Date };
          };
          data: { count: number | { increment: number }; windowStart?: Date };
        }) => {
          const row = state.row;
          let ok = !!row;
          if (ok && row) {
            if (args.where.count && !(row.count < args.where.count.lt)) ok = false;
            if (
              args.where.windowStart?.gt &&
              !(row.windowStart > args.where.windowStart.gt)
            )
              ok = false;
            if (
              args.where.windowStart?.lte &&
              !(row.windowStart <= args.where.windowStart.lte)
            )
              ok = false;
          }
          if (ok && row) {
            row.count =
              typeof args.data.count === "number"
                ? args.data.count
                : row.count + args.data.count.increment;
            if (args.data.windowStart) row.windowStart = args.data.windowStart;
          }
          await Promise.resolve();
          return { count: ok ? 1 : 0 };
        }
      ),
      findUnique: vi.fn(async () => state.row),
      create: vi.fn(async (args: { data: { key: string; count: number; windowStart: Date } }) => {
        if (state.row) throw new Error("P2002");
        state.row = { ...args.data };
        return state.row;
      }),
    },
  },
}));

import { claimRateLimitSlot } from "./rate-limit";

beforeEach(() => {
  state.row = null;
});

describe("claimRateLimitSlot", () => {
  it("10 klaim BERSAMAAN dengan batas 3 -> hanya 3 yang lolos", async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        claimRateLimitSlot("otp-verify:ip:1.2.3.4", 3, 60_000)
      )
    );
    expect(results.filter(Boolean)).toHaveLength(3);
    expect(state.row?.count).toBe(3);
  });

  it("jendela kedaluwarsa direset, klaim bersamaan tetap dibatasi", async () => {
    state.row = {
      key: "k",
      count: 3,
      windowStart: new Date(Date.now() - 120_000),
    };
    const results = await Promise.all(
      Array.from({ length: 6 }, () => claimRateLimitSlot("k", 3, 60_000))
    );
    expect(results.filter(Boolean)).toHaveLength(3);
    expect(state.row?.count).toBe(3);
  });

  it("batas 1 (kirim ulang OTP 1x/menit): hanya 1 dari gelombang bersamaan", async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        claimRateLimitSlot("otp-resend-min:a@b.id", 1, 60_000)
      )
    );
    expect(results.filter(Boolean)).toHaveLength(1);
  });
});

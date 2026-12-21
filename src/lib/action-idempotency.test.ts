import { describe, it, expect, vi } from "vitest";

// Sama seperti idempotency.test.ts: bot-idempotency mengimpor Prisma /
// NextResponse / utils/api — di-mock supaya logika dedupe jalan tanpa DB.
vi.mock("@prisma/client", () => ({ Prisma: {} }));
vi.mock("@/lib/prisma", () => ({ default: {} }));
vi.mock("@/lib/utils/api", () => ({
  successResponse: (data: unknown, message?: string, status = 200) => ({
    data,
    message,
    status,
  }),
}));
vi.mock("@/lib/utils/stock-units", () => ({
  isUniqueViolation: (e: unknown) =>
    typeof e === "object" &&
    e !== null &&
    "code" in e &&
    (e as { code?: string }).code === "P2002",
}));
vi.mock("next/server", () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({
      body,
      status: init?.status ?? 200,
    }),
  },
}));

import {
  runIdempotentAction,
  normalizeActionIdempotencyKey,
  scopedIdempotencyEndpoint,
  IDEMPOTENCY_CONFLICT_MESSAGE,
  IDEMPOTENCY_PROCESSING_MESSAGE,
} from "./action-idempotency";
import type { IdempotencyStore, IdempotencyRow } from "./bot-idempotency";

/** Fake store: unique [key, endpoint], create kedua melempar P2002. */
function createFakeStore(): IdempotencyStore {
  const rows = new Map<string, IdempotencyRow>();
  const id = (key: string, endpoint: string) => `${endpoint}::${key}`;
  return {
    async findUnique({ key, endpoint }) {
      return rows.get(id(key, endpoint)) ?? null;
    },
    async create({ key, endpoint, requestHash, status, responseJson }) {
      await Promise.resolve();
      if (rows.has(id(key, endpoint))) {
        const err = new Error("Unique constraint failed") as Error & {
          code: string;
        };
        err.code = "P2002";
        throw err;
      }
      rows.set(id(key, endpoint), {
        requestHash,
        status: status ?? null,
        responseJson: responseJson ?? null,
        updatedAt: new Date(),
      });
      return {};
    },
    async updateMany({ key, endpoint, requestHash, status, responseJson }) {
      const row = rows.get(id(key, endpoint));
      if (!row || row.requestHash !== requestHash) return { count: 0 };
      if (status !== undefined) row.status = status;
      if (responseJson !== undefined) row.responseJson = responseJson;
      row.updatedAt = new Date();
      return { count: 1 };
    },
    async deleteMany({ key, endpoint, requestHash }) {
      const row = rows.get(id(key, endpoint));
      if (!row || row.requestHash !== requestHash) return { count: 0 };
      if (row.responseJson !== null && row.responseJson !== undefined) {
        return { count: 0 };
      }
      rows.delete(id(key, endpoint));
      return { count: 1 };
    },
  };
}

type Result = { success: boolean; data?: { id: string }; error?: string };

function run(
  store: IdempotencyStore,
  overrides: Partial<Parameters<typeof runIdempotentAction<Result>>[0]> = {}
) {
  return runIdempotentAction<Result>({
    key: "11111111-2222-3333-4444-555555555555",
    action: "action:pos:create",
    userId: "user-kasir-1",
    payload: { customerId: "c1", grandTotal: 50000 },
    run: async () => ({ success: true, data: { id: "sale-1" } }),
    store,
    ...overrides,
  });
}

describe("runIdempotentAction (pengaman klik dobel server action)", () => {
  it("klik dobel: handler jalan sekali, kiriman kedua replay hasil pertama", async () => {
    const store = createFakeStore();
    let calls = 0;
    const handler = async (): Promise<Result> => {
      calls += 1;
      return { success: true, data: { id: `sale-${calls}` } };
    };
    const first = await run(store, { run: handler });
    const second = await run(store, { run: handler });
    expect(calls).toBe(1);
    expect(first.data?.id).toBe("sale-1");
    expect(second).toEqual(first);
  });

  it("dua kiriman bersamaan: satu jalan, satu ditolak sedang diproses", async () => {
    const store = createFakeStore();
    let calls = 0;
    let releaseHandler!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseHandler = resolve;
    });
    const handler = async (): Promise<Result> => {
      calls += 1;
      await gate;
      return { success: true, data: { id: "sale-1" } };
    };
    const firstPromise = run(store, { run: handler });
    // Beri kesempatan kiriman pertama mereservasi kunci.
    await new Promise((r) => setTimeout(r, 10));
    const second = await run(store, { run: handler });
    expect(second.success).toBe(false);
    expect(second.error).toBe(IDEMPOTENCY_PROCESSING_MESSAGE);
    releaseHandler();
    const first = await firstPromise;
    expect(first.success).toBe(true);
    expect(calls).toBe(1);
  });

  it("kunci sama isi beda ditolak konflik, handler tidak jalan lagi", async () => {
    const store = createFakeStore();
    await run(store);
    let calls = 0;
    const conflict = await run(store, {
      payload: { customerId: "c1", grandTotal: 99999 },
      run: async () => {
        calls += 1;
        return { success: true, data: { id: "sale-2" } };
      },
    });
    expect(conflict.success).toBe(false);
    expect(conflict.error).toBe(IDEMPOTENCY_CONFLICT_MESSAGE);
    expect(calls).toBe(0);
  });

  it("handler gagal melepas reservasi: retry kunci sama boleh jalan", async () => {
    const store = createFakeStore();
    const failed = await run(store, {
      run: async () => ({ success: false, error: "Stok tidak cukup" }),
    });
    expect(failed.success).toBe(false);
    const retried = await run(store);
    expect(retried.success).toBe(true);
    expect(retried.data?.id).toBe("sale-1");
  });

  it("handler melempar error melepas reservasi lalu error diteruskan", async () => {
    const store = createFakeStore();
    await expect(
      run(store, {
        run: async () => {
          throw new Error("DB putus");
        },
      })
    ).rejects.toThrow("DB putus");
    const retried = await run(store);
    expect(retried.success).toBe(true);
  });

  it("kunci sama dari pengguna lain tidak saling mengunci (per pengirim)", async () => {
    const store = createFakeStore();
    const a = await run(store, { userId: "user-a" });
    let calls = 0;
    const b = await run(store, {
      userId: "user-b",
      run: async () => {
        calls += 1;
        return { success: true, data: { id: "sale-b" } };
      },
    });
    expect(a.data?.id).toBe("sale-1");
    expect(b.data?.id).toBe("sale-b");
    expect(calls).toBe(1);
  });

  it("tanpa kunci / kunci tidak valid: jalan normal seperti dulu", async () => {
    const store = createFakeStore();
    let calls = 0;
    const handler = async (): Promise<Result> => {
      calls += 1;
      return { success: true, data: { id: `sale-${calls}` } };
    };
    await run(store, { key: undefined, run: handler });
    await run(store, { key: "kunci dengan spasi!", run: handler });
    await run(store, { key: "x".repeat(300), run: handler });
    expect(calls).toBe(3);
  });

  it("sanitizeSnapshot: yang disimpan & di-replay sudah dibersihkan", async () => {
    const store = createFakeStore();
    type WithBuy = {
      success: boolean;
      data: { id: string; buyPrice: number };
    };
    const options = {
      key: "kunci-produk-1",
      action: "action:product:create",
      userId: "admin-1",
      payload: { name: "Semen" },
      store,
      sanitizeSnapshot: (r: WithBuy) => ({
        ...r,
        data: { ...r.data, buyPrice: 0 },
      }),
    };
    const first = await runIdempotentAction<WithBuy>({
      ...options,
      run: async () => ({ success: true, data: { id: "p1", buyPrice: 50000 } }),
    });
    const replay = await runIdempotentAction<WithBuy>({
      ...options,
      run: async () => ({ success: true, data: { id: "p2", buyPrice: 50000 } }),
    });
    // Respons pertama tidak diubah; replay tidak membawa harga beli.
    expect(first.data.buyPrice).toBe(50000);
    expect(replay.data).toEqual({ id: "p1", buyPrice: 0 });
  });
});

describe("normalizeActionIdempotencyKey", () => {
  it("menerima UUID dan ID aman, menolak kosong/aneh/terlalu panjang", () => {
    expect(normalizeActionIdempotencyKey("  abc-123_DEF:1.2  ")).toBe(
      "abc-123_DEF:1.2"
    );
    expect(normalizeActionIdempotencyKey("")).toBeNull();
    expect(normalizeActionIdempotencyKey(null)).toBeNull();
    expect(normalizeActionIdempotencyKey(undefined)).toBeNull();
    expect(normalizeActionIdempotencyKey("-diawali-strip")).toBeNull();
    expect(normalizeActionIdempotencyKey("a".repeat(256))).toBeNull();
  });

  it("endpoint dibatasi per pengirim", () => {
    expect(scopedIdempotencyEndpoint("action:pos:create", "u1")).toBe(
      "action:pos:create:u1"
    );
  });
});

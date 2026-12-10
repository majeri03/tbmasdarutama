import { describe, it, expect, vi } from "vitest";

// bot-idempotency.ts mengimpor Prisma client (belum ter-generate di
// sandbox ini), NextResponse, dan utils/api — semuanya di-mock supaya
// test logika dedupe jalan tanpa DB. Yang diuji adalah logika
// check/save di bot-idempotency.ts itu sendiri, dengan fake store.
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
  checkIdempotency,
  saveIdempotency,
  getIdempotencyKey,
  releaseIdempotencyReservation,
  hashIdempotencyPayload,
  type IdempotencyStore,
  type IdempotencyRow,
} from "./bot-idempotency";

/**
 * Fake store (tanpa DB) yang meniru semantik Prisma untuk kunci
 * idempotency: unique [key, endpoint] — create kedua dengan kunci
 * yang sama melempar { code: "P2002" }.
 */
function createFakeStore(): IdempotencyStore & {
  rows: Map<string, IdempotencyRow & { key: string; endpoint: string }>;
} {
  const rows = new Map<string, IdempotencyRow & { key: string; endpoint: string }>();
  const id = (key: string, endpoint: string) => `${endpoint}::${key}`;
  return {
    rows,
    async findUnique({ key, endpoint }) {
      return rows.get(id(key, endpoint)) ?? null;
    },
    async create({ key, endpoint, requestHash, status, responseJson }) {
      // Yield sekali supaya dua check yang balapan sama-sama sempat
      // melewati findUnique-null sebelum salah satu create.
      await Promise.resolve();
      if (rows.has(id(key, endpoint))) {
        const err = new Error("Unique constraint failed") as Error & {
          code: string;
        };
        err.code = "P2002";
        throw err;
      }
      rows.set(id(key, endpoint), {
        key,
        endpoint,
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
      row.requestHash = requestHash;
      if (status !== undefined) row.status = status;
      if (responseJson !== undefined) row.responseJson = responseJson;
      row.updatedAt = new Date();
      return { count: 1 };
    },
    async deleteMany({ key, endpoint, requestHash }) {
      const row = rows.get(id(key, endpoint));
      // Hanya hapus reservasi TANPA snapshot (cermin adapter Prisma).
      if (!row || row.requestHash !== requestHash) return { count: 0 };
      if (row.responseJson !== null && row.responseJson !== undefined)
        return { count: 0 };
      rows.delete(id(key, endpoint));
      return { count: 1 };
    },
  };
}

describe("checkIdempotency / saveIdempotency (fake store)", () => {
  it("proceed -> simpan -> replay mengembalikan snapshot & status yang sama", async () => {
    const store = createFakeStore();
    const body = { productId: "p1", quantity: 2 };
    expect(await checkIdempotency("k1", "/api/sales", body, store)).toEqual({
      kind: "proceed",
    });
    await saveIdempotency("k1", "/api/sales", body, 201, { id: "sale-1" }, store);
    expect(await checkIdempotency("k1", "/api/sales", body, store)).toEqual({
      kind: "replay",
      status: 201,
      body: { id: "sale-1" },
    });
  });

  it("kunci sama + isi beda -> conflict; kunci sama beda endpoint -> independen", async () => {
    const store = createFakeStore();
    await checkIdempotency("k1", "/api/sales", { a: 1 }, store);
    await saveIdempotency("k1", "/api/sales", { a: 1 }, 200, { ok: true }, store);
    expect(await checkIdempotency("k1", "/api/sales", { a: 2 }, store)).toEqual({
      kind: "conflict",
    });
    expect(
      await checkIdempotency("k1", "/api/debts/payments", { a: 2 }, store)
    ).toEqual({ kind: "proceed" });
  });

  it("dua check bersamaan: satu proceed, satu processing (tidak ada tulis ganda)", async () => {
    const store = createFakeStore();
    const body = { productId: "p1", quantity: 2 };
    const [first, second] = await Promise.all([
      checkIdempotency("race-1", "/api/sales", body, store),
      checkIdempotency("race-1", "/api/sales", body, store),
    ]);
    const kinds = [first.kind, second.kind].sort();
    expect(kinds).toEqual(["proceed", "processing"]);
    expect(store.rows.size).toBe(1);
  });

  it("reservasi basi (>5 menit tanpa snapshot) bisa diambil alih retry", async () => {
    const store = createFakeStore();
    const body = { productId: "p1", quantity: 2 };
    expect(await checkIdempotency("k-stale", "/api/sales", body, store)).toEqual({
      kind: "proceed",
    });
    // Tanpa snapshot -> check kedua = processing.
    expect(await checkIdempotency("k-stale", "/api/sales", body, store)).toEqual({
      kind: "processing",
    });
    // Majukan updatedAt 6 menit ke masa lalu -> boleh diambil alih.
    const row = store.rows.get("/api/sales::k-stale");
    row!.updatedAt = new Date(Date.now() - 6 * 60 * 1000);
    expect(await checkIdempotency("k-stale", "/api/sales", body, store)).toEqual({
      kind: "proceed",
    });
  });

  it("save dengan hash beda TIDAK menimpa snapshot yang sudah ada", async () => {
    const store = createFakeStore();
    await checkIdempotency("k1", "/api/sales", { a: 1 }, store);
    await saveIdempotency("k1", "/api/sales", { a: 1 }, 200, { v: 1 }, store);
    await saveIdempotency("k1", "/api/sales", { a: 2 }, 200, { v: 2 }, store);
    expect(await checkIdempotency("k1", "/api/sales", { a: 1 }, store)).toEqual({
      kind: "replay",
      status: 200,
      body: { v: 1 },
    });
  });
});

describe("getIdempotencyKey", () => {
  const req = (headers: Record<string, string>) =>
    new Request("http://localhost/api/sales", { headers });
  it("header diutamakan atas body", () => {
    expect(
      getIdempotencyKey(req({ "Idempotency-Key": "hdr-1" }), {
        idempotencyKey: "body-1",
      })
    ).toBe("hdr-1");
  });
  it("fallback ke field body idempotencyKey (kompat APK)", () => {
    expect(getIdempotencyKey(req({}), { idempotencyKey: "body-1" })).toBe("body-1");
    expect(getIdempotencyKey(req({}), {})).toBeNull();
    expect(getIdempotencyKey(req({}), null)).toBeNull();
  });
  it("header kosong / terlalu panjang -> null", () => {
    expect(getIdempotencyKey(req({ "Idempotency-Key": "   " }), null)).toBeNull();
    expect(
      getIdempotencyKey(req({ "Idempotency-Key": "x".repeat(256) }), null)
    ).toBeNull();
  });
});

describe("releaseIdempotencyReservation (FIX AUDIT 9 Des 2026, LOG-307)", () => {
  it("melepas reservasi tanpa snapshot supaya retry kunci yang sama bisa jalan lagi", async () => {
    const store = createFakeStore();
    const body = { amount: 100 };
    expect(await checkIdempotency("k-rel", "/api/sales", body, store)).toEqual({
      kind: "proceed",
    });
    // Tanpa dilepas: retry mendapat "processing".
    expect(await checkIdempotency("k-rel", "/api/sales", body, store)).toEqual({
      kind: "processing",
    });
    // Dilepas (handler gagal validasi): retry boleh jalan lagi.
    await releaseIdempotencyReservation("k-rel", "/api/sales", body, store);
    expect(await checkIdempotency("k-rel", "/api/sales", body, store)).toEqual({
      kind: "proceed",
    });
  });

  it("TIDAK menghapus snapshot yang sudah tersimpan (replay tetap aman)", async () => {
    const store = createFakeStore();
    await checkIdempotency("k-snap", "/api/sales", { a: 1 }, store);
    await saveIdempotency("k-snap", "/api/sales", { a: 1 }, 201, { v: 1 }, store);
    await releaseIdempotencyReservation("k-snap", "/api/sales", { a: 1 }, store);
    expect(await checkIdempotency("k-snap", "/api/sales", { a: 1 }, store)).toEqual({
      kind: "replay",
      status: 201,
      body: { v: 1 },
    });
  });

  it("TIDAK menghapus reservasi bila hash body beda", async () => {
    const store = createFakeStore();
    await checkIdempotency("k-hash", "/api/sales", { a: 1 }, store);
    await releaseIdempotencyReservation("k-hash", "/api/sales", { a: 2 }, store);
    expect(await checkIdempotency("k-hash", "/api/sales", { a: 1 }, store)).toEqual({
      kind: "processing",
    });
  });
});

describe("hashIdempotencyPayload (FIX AUDIT 9 Des 2026, LOG-308)", () => {
  it("payload yang hanya berbeda di field Date menghasilkan hash beda", () => {
    const h1 = hashIdempotencyPayload({ date: new Date("2026-12-09T00:00:00.000Z") });
    const h2 = hashIdempotencyPayload({ date: new Date("2026-12-10T00:00:00.000Z") });
    expect(h1).not.toBe(h2);
    // Tanggal yang sama -> hash sama.
    expect(
      hashIdempotencyPayload({ date: new Date("2026-12-09T00:00:00.000Z") })
    ).toBe(h1);
  });
});

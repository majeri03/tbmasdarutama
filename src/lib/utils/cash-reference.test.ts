import { describe, it, expect, vi } from "vitest";

// stock-units.ts mengimpor Prisma client (belum ter-generate di sandbox
// ini) — di-mock. Fungsi kas hanya memakai objek tx yang di-inject.
vi.mock("@prisma/client", () => ({ Prisma: {} }));
vi.mock("@/lib/prisma", () => ({ default: {} }));

import { recordCashIn, adjustSaleCashMovement, reverseCashIn } from "./stock-units";

function makeTx(opts: {
  /** Baris yang dikembalikan findFirst saleId -> baris kas (atau null). */
  bySaleId?: Record<string, unknown>;
  /** Baris yang dikembalikan findFirst description -> baris kas. */
  byDescription?: Record<string, unknown>;
} = {}) {
  const findFirst = vi.fn(async (args: { where: Record<string, unknown> }) => {
    if (args.where.saleId && opts.bySaleId?.[String(args.where.saleId)]) {
      const row = opts.bySaleId[String(args.where.saleId)] as { type?: string };
      // Baris hanya cocok bila type-nya sesuai (IN vs OUT) — seperti
      // query Prisma aslinya.
      if (!args.where.type || row.type === args.where.type) return row;
      return null;
    }
    if (args.where.description && opts.byDescription?.[String(args.where.description)]) {
      return opts.byDescription[String(args.where.description)];
    }
    return null;
  });
  return {
    cashMovement: {
      findFirst,
      create: vi.fn(async () => ({ id: "cm-new" })),
      update: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
    },
  };
}

describe("recordCashIn (Round 2 P5c)", () => {
  it("menyimpan saleId di baris kas", async () => {
    const tx = makeTx();
    await recordCashIn(tx as never, {
      amount: 100000,
      description: "Penjualan INV-20261207-0001",
      userId: "u1",
      saleId: "sale-1",
    });
    expect(tx.cashMovement.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ saleId: "sale-1", type: "IN", amount: 100000 }),
    });
  });
});

describe("adjustSaleCashMovement (Round 2 P5c)", () => {
  it("mencari via saleId dulu — description tidak dipakai bila ketemu", async () => {
    const row = { id: "cm-1", amount: 100000, type: "IN" };
    const tx = makeTx({ bySaleId: { "sale-1": row } });
    await adjustSaleCashMovement(tx as never, {
      invoiceNumber: "INV-1",
      newCashInAmount: 150000,
      userId: "u1",
      saleId: "sale-1",
    });
    expect(tx.cashMovement.findFirst).toHaveBeenCalledTimes(1);
    expect(tx.cashMovement.findFirst).toHaveBeenCalledWith({
      where: { saleId: "sale-1", type: "IN" },
    });
    expect(tx.cashMovement.update).toHaveBeenCalledWith({
      where: { id: "cm-1" },
      data: { amount: 150000 },
    });
  });

  it("fallback description untuk baris lama + log peringatan", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const row = { id: "cm-legacy", amount: 100000, type: "IN" };
    const tx = makeTx({ byDescription: { "Penjualan INV-1": row } });
    await adjustSaleCashMovement(tx as never, {
      invoiceNumber: "INV-1",
      newCashInAmount: 100000,
      userId: "u1",
      saleId: "sale-1",
    });
    expect(tx.cashMovement.findFirst).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("CASH_REF_FALLBACK"));
    warn.mockRestore();
  });

  it("baris baru yang dibuat ikut menyimpan saleId", async () => {
    const tx = makeTx();
    await adjustSaleCashMovement(tx as never, {
      invoiceNumber: "INV-1",
      newCashInAmount: 50000,
      userId: "u1",
      saleId: "sale-1",
    });
    expect(tx.cashMovement.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ saleId: "sale-1" }),
    });
  });
});

describe("reverseCashIn (Round 2 P5c)", () => {
  it("membalik via saleId dan baris OUT ikut menyimpan saleId", async () => {
    const row = { id: "cm-1", amount: 100000, type: "IN" };
    const tx = makeTx({ bySaleId: { "sale-1": row } });
    await reverseCashIn(tx as never, {
      invoiceNumber: "INV-1",
      userId: "u1",
      saleId: "sale-1",
    });
    expect(tx.cashMovement.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        type: "OUT",
        amount: 100000,
        description: "Pembatalan INV-1",
        saleId: "sale-1",
      }),
    });
  });

  it("sudah dibalik (OUT dengan saleId yang sama) -> tidak membuat baris kedua", async () => {
    const tx = makeTx({
      bySaleId: { "sale-1": { id: "cm-1", amount: 100000, type: "IN" } },
    });
    // findFirst kedua (OUT) harus mengembalikan baris pembatalan.
    tx.cashMovement.findFirst.mockImplementation(async (args: {
      where: Record<string, unknown>;
    }) => {
      if (args.where.type === "OUT") return { id: "cm-out" };
      if (args.where.saleId) return { id: "cm-1", amount: 100000, type: "IN" };
      return null;
    });
    await reverseCashIn(tx as never, {
      invoiceNumber: "INV-1",
      userId: "u1",
      saleId: "sale-1",
    });
    expect(tx.cashMovement.create).not.toHaveBeenCalled();
  });

  it("tanpa saleId (legacy) -> fallback description, tanpa warn", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const row = { id: "cm-legacy", amount: 100000, type: "IN" };
    const tx = makeTx({ byDescription: { "Penjualan INV-1": row } });
    await reverseCashIn(tx as never, { invoiceNumber: "INV-1", userId: "u1" });
    expect(tx.cashMovement.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ saleId: null }),
    });
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});

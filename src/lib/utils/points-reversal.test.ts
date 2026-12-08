import { describe, it, expect, vi } from "vitest";

// stock-units.ts mengimpor Prisma client (belum ter-generate di sandbox
// ini) — di-mock. Fungsi yang diuji hanya memakai objek tx yang
// di-inject, jadi fake tx cukup untuk membuktikan logikanya.
vi.mock("@prisma/client", () => ({ Prisma: {} }));
vi.mock("@/lib/prisma", () => ({ default: {} }));

import { adjustCustomerPoints, reverseSalePoints } from "./stock-units";

function makeTx(opts: {
  customerType?: string | null;
  updateManyCount?: number;
  setting?: { pointsEnabled: boolean; pointsRupiahPerPoint: number } | null;
} = {}) {
  return {
    customer: {
      findUnique: vi.fn(async () =>
        opts.customerType === null ? null : { type: opts.customerType ?? "REGULER" }
      ),
      updateMany: vi.fn(async () => ({ count: opts.updateManyCount ?? 1 })),
      update: vi.fn(async () => ({})),
    },
    storeSetting: {
      findFirst: vi.fn(
        async () => opts.setting ?? { pointsEnabled: true, pointsRupiahPerPoint: 10000 }
      ),
    },
  };
}

describe("adjustCustomerPoints (Round 2 P5a)", () => {
  it("delta positif -> increment", async () => {
    const tx = makeTx();
    await adjustCustomerPoints(tx as never, "cust-1", 5);
    expect(tx.customer.update).toHaveBeenCalledWith({
      where: { id: "cust-1" },
      data: { points: { increment: 5 } },
    });
    expect(tx.customer.updateMany).not.toHaveBeenCalled();
  });

  it("delta negatif dengan poin cukup -> decrement bersyarat", async () => {
    const tx = makeTx();
    await adjustCustomerPoints(tx as never, "cust-1", -3);
    expect(tx.customer.updateMany).toHaveBeenCalledWith({
      where: { id: "cust-1", points: { gte: 3 } },
      data: { points: { decrement: 3 } },
    });
    expect(tx.customer.update).not.toHaveBeenCalled();
  });

  it("delta negatif dengan poin kurang -> habiskan sisa (jepit di 0)", async () => {
    const tx = makeTx({ updateManyCount: 0 });
    await adjustCustomerPoints(tx as never, "cust-1", -10);
    expect(tx.customer.updateMany).toHaveBeenCalled();
    expect(tx.customer.update).toHaveBeenCalledWith({
      where: { id: "cust-1" },
      data: { points: 0 },
    });
  });

  it("delta 0 / customer null -> tidak ada tulis", async () => {
    const tx = makeTx();
    await adjustCustomerPoints(tx as never, "cust-1", 0);
    await adjustCustomerPoints(tx as never, null, 5);
    expect(tx.customer.update).not.toHaveBeenCalled();
    expect(tx.customer.updateMany).not.toHaveBeenCalled();
  });
});

describe("reverseSalePoints memakai Sale.pointsEarned (Round 2 P5b)", () => {
  it("poin tersimpan dipakai langsung — pengaturan toko TIDAK dibaca", async () => {
    const tx = makeTx();
    await reverseSalePoints(tx as never, {
      customerId: "cust-1",
      paymentMethod: "CASH",
      grandTotal: 25000,
      pointsEarned: 7,
    });
    expect(tx.storeSetting.findFirst).not.toHaveBeenCalled();
    expect(tx.customer.updateMany).toHaveBeenCalledWith({
      where: { id: "cust-1", points: { gte: 7 } },
      data: { points: { decrement: 7 } },
    });
  });

  it("penjualan lama (pointsEarned 0) -> fallback hitung-ulang dari tarif saat ini", async () => {
    const tx = makeTx();
    await reverseSalePoints(tx as never, {
      customerId: "cust-1",
      paymentMethod: "CASH",
      grandTotal: 25000,
      pointsEarned: 0,
    });
    expect(tx.storeSetting.findFirst).toHaveBeenCalled();
    // floor(25000 / 10000) = 2
    expect(tx.customer.updateMany).toHaveBeenCalledWith({
      where: { id: "cust-1", points: { gte: 2 } },
      data: { points: { decrement: 2 } },
    });
  });

  it("CREDIT / UMUM -> tidak ada pengembalian", async () => {
    const tx = makeTx({ customerType: "UMUM" });
    await reverseSalePoints(tx as never, {
      customerId: "cust-1",
      paymentMethod: "CREDIT",
      grandTotal: 25000,
      pointsEarned: 0,
    });
    expect(tx.customer.updateMany).not.toHaveBeenCalled();
    expect(tx.customer.update).not.toHaveBeenCalled();
  });
});

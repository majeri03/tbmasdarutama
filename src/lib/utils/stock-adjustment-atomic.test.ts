import { describe, it, expect, vi } from "vitest";

// stock-units.ts mengimpor Prisma client (belum ter-generate di sandbox
// ini) — di-mock supaya test helper atomik jalan tanpa DB. Yang diuji
// adalah logika applyConditionalStockUpdate + runWithStockConflictRetry
// itu sendiri, dengan fake tx yang meniru semantik updateMany
// bersyarat Prisma.
vi.mock("@prisma/client", () => ({ Prisma: {} }));
vi.mock("@/lib/prisma", () => ({ default: {} }));

import {
  applyConditionalStockUpdate,
  runWithStockConflictRetry,
  STOCK_CONFLICT,
} from "./stock-units";

/** Fake tx: satu baris produk + updateMany bersyarat (count 1/0). */
function createFakeTx(initialStock: number) {
  let currentStock = initialStock;
  return {
    get stock() {
      return currentStock;
    },
    product: {
      updateMany: async (args: {
        where: { id: string; currentStock: number };
        data: { currentStock: number };
      }) => {
        // Yield supaya dua "transaksi" bersamaan bisa saling menyalip
        // seperti di Read Committed.
        await Promise.resolve();
        if (args.where.currentStock !== currentStock) return { count: 0 };
        currentStock = args.data.currentStock;
        return { count: 1 };
      },
      // Pola LAMA: tx.product.update tanpa syarat — selalu menang,
      // menimpa tulisan transaksi lain yang lebih dulu.
      update: async (args: { data: { currentStock: number } }) => {
        await Promise.resolve();
        currentStock = args.data.currentStock;
        return { count: 1 };
      },
    },
  };
}

describe("applyConditionalStockUpdate", () => {
  it("berhasil bila stok masih sama dengan yang dibaca", async () => {
    const tx = createFakeTx(10);
    await applyConditionalStockUpdate(
      tx as unknown as Parameters<typeof applyConditionalStockUpdate>[0],
      "p1",
      10,
      15
    );
    expect(tx.stock).toBe(15);
  });
  it("melempar STOCK_CONFLICT bila stok sudah berubah sejak dibaca", async () => {
    const tx = createFakeTx(10);
    await expect(
      applyConditionalStockUpdate(
        tx as unknown as Parameters<typeof applyConditionalStockUpdate>[0],
        "p1",
        9,
        15
      )
    ).rejects.toThrow(STOCK_CONFLICT);
    expect(tx.stock).toBe(10);
  });
});

describe("runWithStockConflictRetry", () => {
  it("mengulang bila STOCK_CONFLICT, lalu berhasil", async () => {
    let calls = 0;
    const result = await runWithStockConflictRetry(async () => {
      calls += 1;
      if (calls < 3) throw new Error(STOCK_CONFLICT);
      return "ok";
    });
    expect(result).toBe("ok");
    expect(calls).toBe(3);
  });
  it("error lain langsung dilempar tanpa diulang", async () => {
    let calls = 0;
    await expect(
      runWithStockConflictRetry(async () => {
        calls += 1;
        throw new Error("PRODUCT_NOT_FOUND");
      })
    ).rejects.toThrow("PRODUCT_NOT_FOUND");
    expect(calls).toBe(1);
  });
  it("menyerah sesudah 3 percobaan bila konflik terus", async () => {
    let calls = 0;
    await expect(
      runWithStockConflictRetry(async () => {
        calls += 1;
        throw new Error(STOCK_CONFLICT);
      })
    ).rejects.toThrow(STOCK_CONFLICT);
    expect(calls).toBe(3);
  });
});

describe("lost update: dua adjustment bersamaan (WEB-LOG-04)", () => {
  /**
   * Simulasi pola LAMA (read-then-write tanpa syarat): A dan B
   * sama-sama membaca 10, sama-sama menulis 15 -> update B hilang.
   * Test ini mendokumentasikan bug yang diperbaiki (bukan menguji
   * kode produksi — pola lama sudah tidak ada di codebase).
   */
  it("pola lama KEHILANGAN satu update (final 15, seharusnya 20)", async () => {
    const tx = createFakeTx(10);
    async function oldAdjust(delta: number) {
      const fresh = tx.stock;
      await Promise.resolve();
      // Tulis tanpa syarat (tx.product.update biasa) — menimpa apa
      // pun yang terjadi di tengah jalan.
      await tx.product.update({
        data: { currentStock: fresh + delta },
      });
    }
    await Promise.all([oldAdjust(5), oldAdjust(5)]);
    // Keduanya menulis 15: hasil akhir 15, bukan 20.
    expect(tx.stock).toBe(15);
  });

  /**
   * Simulasi pola BARU (baca -> updateMany bersyarat -> retry):
   * A menulis 15; B gagal (stok sudah 15, bukan 10) lalu membaca
   * ulang dan menulis 20. Tidak ada update yang hilang.
   */
  it("pola baru TIDAK kehilangan update (final 20)", async () => {
    const tx = createFakeTx(10);
    async function newAdjust(delta: number) {
      await runWithStockConflictRetry(async () => {
        const fresh = tx.stock;
        await Promise.resolve();
        await applyConditionalStockUpdate(
          tx as unknown as Parameters<typeof applyConditionalStockUpdate>[0],
          "p1",
          fresh,
          fresh + delta
        );
      });
    }
    await Promise.all([newAdjust(5), newAdjust(5)]);
    expect(tx.stock).toBe(20);
  });
});

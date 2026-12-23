import { describe, it, expect } from "vitest";
import {
  computeStockAdjustment,
  computeBotAdjustment,
  computeDeleteReversal,
} from "./stock-adjustment";

describe("computeStockAdjustment (WEB-LOG-04)", () => {
  it("IN menambah, OUT mengurangi, RETURN menambah", () => {
    expect(
      computeStockAdjustment({ currentStock: 10, type: "IN", quantity: 5 })
    ).toEqual({ newStock: 15, movementType: "IN", movementQty: 5 });
    expect(
      computeStockAdjustment({ currentStock: 10, type: "OUT", quantity: 4 })
    ).toEqual({ newStock: 6, movementType: "OUT", movementQty: 4 });
    expect(
      computeStockAdjustment({ currentStock: 10, type: "RETURN", quantity: 3 })
    ).toEqual({ newStock: 13, movementType: "RETURN", movementQty: 3 });
  });
  it("ADJUSTMENT memakai level absolut; movement dicatat sebagai selisih IN/OUT", () => {
    expect(
      computeStockAdjustment({ currentStock: 10, type: "ADJUSTMENT", quantity: 14 })
    ).toEqual({ newStock: 14, movementType: "IN", movementQty: 4 });
    expect(
      computeStockAdjustment({ currentStock: 10, type: "ADJUSTMENT", quantity: 7 })
    ).toEqual({ newStock: 7, movementType: "OUT", movementQty: 3 });
  });
  it("opname selisih nol (allowZeroDelta) tercatat ADJUSTMENT qty 0, stok tetap", () => {
    expect(
      computeStockAdjustment({
        currentStock: 12,
        type: "ADJUSTMENT",
        quantity: 12,
        allowZeroDelta: true,
      })
    ).toEqual({ newStock: 12, movementType: "ADJUSTMENT", movementQty: 0 });
    expect(
      computeStockAdjustment({
        currentStock: 0,
        type: "ADJUSTMENT",
        quantity: 0,
        allowZeroDelta: true,
      })
    ).toEqual({ newStock: 0, movementType: "ADJUSTMENT", movementQty: 0 });
  });
  it("ADJUSTMENT delta 0 ditolak; stok akhir negatif ditolak", () => {
    expect(() =>
      computeStockAdjustment({ currentStock: 10, type: "ADJUSTMENT", quantity: 10 })
    ).toThrow(/tidak ada perubahan/);
    expect(() =>
      computeStockAdjustment({ currentStock: 3, type: "OUT", quantity: 5 })
    ).toThrow(/tidak mencukupi/);
    expect(() =>
      computeStockAdjustment({ currentStock: 10, type: "ADJUSTMENT", quantity: -1 })
    ).toThrow(/tidak mencukupi/);
  });
});

describe("computeBotAdjustment", () => {
  it("delta diterapkan apa adanya", () => {
    expect(
      computeBotAdjustment({ currentStock: 10, delta: -3, reason: "rusak" })
    ).toBe(7);
  });
  it("stok negatif tanpa alasan ditolak; dengan alasan diizinkan", () => {
    expect(() =>
      computeBotAdjustment({ currentStock: 2, delta: -5, reason: "" })
    ).toThrow("NEGATIVE_WITHOUT_REASON");
    expect(
      computeBotAdjustment({ currentStock: 2, delta: -5, reason: "hilang" })
    ).toBe(-3);
  });
});

describe("computeDeleteReversal", () => {
  it("hapus IN/RETURN mengurangi stok; hapus OUT menambah", () => {
    expect(
      computeDeleteReversal({ currentStock: 15, movementType: "IN", movementQty: 5 })
    ).toBe(10);
    expect(
      computeDeleteReversal({ currentStock: 6, movementType: "OUT", movementQty: 4 })
    ).toBe(10);
    expect(
      computeDeleteReversal({ currentStock: 13, movementType: "RETURN", movementQty: 3 })
    ).toBe(10);
  });
  it("pembalikan yang membuat stok negatif ditolak", () => {
    expect(() =>
      computeDeleteReversal({ currentStock: 2, movementType: "IN", movementQty: 5 })
    ).toThrow(/menjadi negatif/);
  });
});

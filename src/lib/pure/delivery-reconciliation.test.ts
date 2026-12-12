import { describe, it, expect } from "vitest";
import {
  validateDeliveryMaps,
  deliveryItemsFromSaleItems,
  subtractSaleQuantitiesPure,
  type QtyByProduct,
} from "./delivery-reconciliation";

function map(
  entries: Array<[string, number, string]>
): QtyByProduct {
  return new Map(
    entries.map(([id, qtyPrimary, name]) => [id, { qtyPrimary, name }])
  );
}

describe("validateDeliveryMaps (WEB-LOG-03)", () => {
  it("lolos bila item DO persis sama dengan sale", () => {
    expect(() =>
      validateDeliveryMaps(
        map([["p1", 6, "Semen"], ["p2", 3, "Pasir"]]),
        map([["p1", 6, "Semen"], ["p2", 3, "Pasir"]])
      )
    ).not.toThrow();
  });
  // 12 Des 2026 (bug DO hanya 1 item): subset DULU lolos, sekarang
  // ditolak — DO parsial mengunci sisa barang selamanya (saleId @unique).
  it("menolak DO subset dari sale (produk sale hilang di DO)", () => {
    expect(() =>
      validateDeliveryMaps(
        map([["p1", 6, "Semen"], ["p2", 3, "Pasir"]]),
        map([["p1", 6, "Semen"]])
      )
    ).toThrow(/belum memuat seluruh barang penjualan.*"Pasir"/);
  });
  it("menolak qty DO kurang dari sale", () => {
    expect(() =>
      validateDeliveryMaps(
        map([["p1", 6, "Semen"]]),
        map([["p1", 4, "Semen"]])
      )
    ).toThrow(/belum memuat seluruh barang penjualan.*"Semen"/);
  });
  it("menolak produk yang tidak ada di sale", () => {
    expect(() =>
      validateDeliveryMaps(
        map([["p1", 6, "Semen"]]),
        map([["p2", 1, "Pasir"]])
      )
    ).toThrow(/tidak ada di penjualan/);
  });
  it("menolak qty melebihi sale", () => {
    expect(() =>
      validateDeliveryMaps(
        map([["p1", 6, "Semen"]]),
        map([["p1", 10, "Semen"]])
      )
    ).toThrow(/melebihi penjualan/);
  });
});

describe("subtractSaleQuantitiesPure (WEB-LOG-03)", () => {
  it("DO sama dengan sale -> map kosong (tidak ada potongan saat DELIVERED)", () => {
    const need = map([["p1", 6, "Semen"]]);
    subtractSaleQuantitiesPure(need, map([["p1", 6, "Semen"]]));
    expect(need.size).toBe(0);
  });
  it("DO lebih besar -> hanya selisih yang tersisa", () => {
    const need = map([
      ["p1", 10, "Semen"],
      ["p2", 2, "Pasir"],
    ]);
    subtractSaleQuantitiesPure(
      need,
      map([
        ["p1", 6, "Semen"],
        ["p2", 5, "Pasir"],
      ])
    );
    expect(need.get("p1")).toEqual({ qtyPrimary: 4, name: "Semen" });
    expect(need.has("p2")).toBe(false);
  });
  it("produk DO yang tidak ada di sale dibiarkan (validasi creation yang menolaknya)", () => {
    const need = map([["p9", 3, "Lain"]]);
    subtractSaleQuantitiesPure(need, map([["p1", 6, "Semen"]]));
    expect(need.get("p9")).toEqual({ qtyPrimary: 3, name: "Lain" });
  });
});

describe("deliveryItemsFromSaleItems (DO lengkap dari sale, 12 Des 2026)", () => {
  it("sale 2 item -> DO 2 item persis (urutan & qty dipertahankan, notes null)", () => {
    expect(
      deliveryItemsFromSaleItems([
        { productId: "p1", unitId: "sak", quantity: 6 },
        { productId: "p2", unitId: "m3", quantity: 3 },
      ])
    ).toEqual([
      { productId: "p1", unitId: "sak", quantity: 6, notes: null },
      { productId: "p2", unitId: "m3", quantity: 3, notes: null },
    ]);
  });
  it("produk sama beda satuan tetap baris terpisah", () => {
    expect(
      deliveryItemsFromSaleItems([
        { productId: "p1", unitId: "sak", quantity: 2 },
        { productId: "p1", unitId: "kg", quantity: 50 },
      ])
    ).toEqual([
      { productId: "p1", unitId: "sak", quantity: 2, notes: null },
      { productId: "p1", unitId: "kg", quantity: 50, notes: null },
    ]);
  });
});

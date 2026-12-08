import { describe, it, expect } from "vitest";
import {
  validateDeliveryMaps,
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
  it("lolos bila item DO subset dari sale", () => {
    expect(() =>
      validateDeliveryMaps(
        map([["p1", 6, "Semen"], ["p2", 3, "Pasir"]]),
        map([["p1", 4, "Semen"]])
      )
    ).not.toThrow();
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

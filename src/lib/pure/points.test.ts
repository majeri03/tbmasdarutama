import { describe, it, expect } from "vitest";
import { pointsEarnedForSale, applyPointsDelta } from "./points";

describe("pointsEarnedForSale", () => {
  const base = {
    paymentMethod: "CASH",
    customerType: "REGULAR",
    grandTotal: 255000,
    pointsEnabled: true,
    rate: 10000,
  };
  it("floor(grandTotal / rate)", () => {
    expect(pointsEarnedForSale(base)).toBe(25);
    expect(pointsEarnedForSale({ ...base, grandTotal: 9999 })).toBe(0);
    expect(pointsEarnedForSale({ ...base, grandTotal: 10000 })).toBe(1);
  });
  it("tidak ada poin untuk CREDIT, UMUM, total 0, poin mati, rate 0", () => {
    expect(pointsEarnedForSale({ ...base, paymentMethod: "CREDIT" })).toBe(0);
    expect(pointsEarnedForSale({ ...base, customerType: "UMUM" })).toBe(0);
    expect(pointsEarnedForSale({ ...base, grandTotal: 0 })).toBe(0);
    expect(pointsEarnedForSale({ ...base, pointsEnabled: false })).toBe(0);
    expect(pointsEarnedForSale({ ...base, rate: 0 })).toBe(0);
  });
});

describe("applyPointsDelta", () => {
  it("menambah/mengurangi biasa", () => {
    expect(applyPointsDelta(100, 25)).toBe(125);
    expect(applyPointsDelta(100, -25)).toBe(75);
  });
  it("dijepit di 0 — poin tidak boleh negatif", () => {
    expect(applyPointsDelta(10, -25)).toBe(0);
    expect(applyPointsDelta(0, -5)).toBe(0);
  });
});

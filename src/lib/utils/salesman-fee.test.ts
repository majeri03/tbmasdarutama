import { describe, it, expect } from "vitest";
import { calcSalesmanFee } from "./salesman-fee";

describe("calcSalesmanFee", () => {
  it("global mati -> fee Rp0 apa pun override per invoice", () => {
    expect(calcSalesmanFee(1000000, false, 5, true, 10)).toEqual({
      enabled: false,
      percent: 10,
      amount: 0,
    });
  });
  it("global hidup + tanpa override -> pakai persen global, dibulatkan ke bawah", () => {
    expect(calcSalesmanFee(255000, true, 5, null, null)).toEqual({
      enabled: true,
      percent: 5,
      amount: 12750,
    });
    // floor: 99999 * 5% = 4999,95 -> 4999
    expect(calcSalesmanFee(99999, true, 5, undefined, undefined).amount).toBe(4999);
  });
  it("override per invoice menang atas global", () => {
    expect(calcSalesmanFee(100000, true, 5, true, 2)).toEqual({
      enabled: true,
      percent: 2,
      amount: 2000,
    });
    expect(calcSalesmanFee(100000, true, 5, false, 10)).toEqual({
      enabled: false,
      percent: 10,
      amount: 0,
    });
  });
  it("grandTotal 0 -> fee 0", () => {
    expect(calcSalesmanFee(0, true, 5, true, 5).amount).toBe(0);
  });
});

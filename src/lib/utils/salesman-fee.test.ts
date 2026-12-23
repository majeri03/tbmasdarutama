import { describe, it, expect } from "vitest";
import { calcSalesmanFee, salesmanFeeSnapshot } from "./salesman-fee";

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

describe("salesmanFeeSnapshot (fee invoice lama tidak berubah retroaktif)", () => {
  it("persen global diubah sesudah jual -> fee invoice lama tetap", () => {
    const snap = salesmanFeeSnapshot({ salesmanFeeEnabled: true, salesmanFeePercent: 5 });
    // Global sekarang 10%, invoice lama tetap 5%.
    expect(
      calcSalesmanFee(255000, true, 10, snap.salesmanFeeEnabled, snap.salesmanFeePercent).amount
    ).toBe(12750);
  });
  it("dibuat saat global mati -> tidak berfee saat global dihidupkan", () => {
    const snap = salesmanFeeSnapshot({ salesmanFeeEnabled: false, salesmanFeePercent: 5 });
    expect(
      calcSalesmanFee(255000, true, 5, snap.salesmanFeeEnabled, snap.salesmanFeePercent).amount
    ).toBe(0);
  });
  it("tanpa baris pengaturan -> default mati, 2%", () => {
    expect(salesmanFeeSnapshot(null)).toEqual({ salesmanFeeEnabled: false, salesmanFeePercent: 2 });
  });
});

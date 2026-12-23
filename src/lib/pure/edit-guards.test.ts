import { describe, it, expect } from "vitest";
import {
  purchaseInitialCashOutOnEdit,
  purchaseSupplierChangeDecision,
  convertUnitPrice,
  productUnitChangeBlocker,
} from "./edit-guards";

describe("purchaseInitialCashOutOnEdit", () => {
  it("DP 200rb + cicilan 300rb: baris kas awal tetap 200rb, bukan 500rb", () => {
    expect(
      purchaseInitialCashOutOnEdit({ preservedPaid: 500000, installmentsPaid: 300000 })
    ).toBe(200000);
  });
  it("belum ada cicilan: kas awal = seluruh yang terbayar", () => {
    expect(
      purchaseInitialCashOutOnEdit({ preservedPaid: 200000, installmentsPaid: 0 })
    ).toBe(200000);
  });
  it("tidak pernah negatif", () => {
    expect(
      purchaseInitialCashOutOnEdit({ preservedPaid: 100000, installmentsPaid: 150000 })
    ).toBe(0);
  });
});

describe("purchaseSupplierChangeDecision", () => {
  it("supplier sama -> tetap", () => {
    expect(
      purchaseSupplierChangeDecision({ oldSupplierId: "a", newSupplierId: "a", preservedPaid: 500000 })
    ).toBe("tetap");
  });
  it("ganti supplier, belum bayar -> utang ikut pindah", () => {
    expect(
      purchaseSupplierChangeDecision({ oldSupplierId: "a", newSupplierId: "b", preservedPaid: 0 })
    ).toBe("pindah-utang");
  });
  it("ganti supplier sesudah ada pembayaran -> tolak", () => {
    expect(
      purchaseSupplierChangeDecision({ oldSupplierId: "a", newSupplierId: "b", preservedPaid: 1 })
    ).toBe("tolak-sudah-bayar");
  });
});

describe("convertUnitPrice", () => {
  it("Rp50.000/Sak (conv 1) -> Kg (conv 50) = Rp1.000/Kg", () => {
    expect(convertUnitPrice({ unitPrice: 50000, fromConversionValue: 1, toConversionValue: 50 })).toBe(1000);
  });
  it("Rp1.000/Kg -> Sak = Rp50.000/Sak", () => {
    expect(convertUnitPrice({ unitPrice: 1000, fromConversionValue: 50, toConversionValue: 1 })).toBe(50000);
  });
  it("satuan sama -> harga tidak berubah", () => {
    expect(convertUnitPrice({ unitPrice: 50000, fromConversionValue: 1, toConversionValue: 1 })).toBe(50000);
  });
});

describe("productUnitChangeBlocker", () => {
  const sak = { unitId: "u-sak", conversionValue: 1, isPrimary: true };
  const kg = { unitId: "u-kg", conversionValue: 50, isPrimary: false };
  const base = {
    oldUnits: [sak, kg],
    currentStock: 0,
    pendingPurchaseUnitIds: [] as string[],
    pendingDeliveryUnitIds: [] as string[],
  };

  it("ganti harga saja (satuan sama) -> aman walau stok ada", () => {
    expect(
      productUnitChangeBlocker({ ...base, newUnits: [sak, kg], currentStock: 10 })
    ).toBeNull();
  });
  it("ganti satuan utama saat stok ada -> ditolak", () => {
    const msg = productUnitChangeBlocker({
      ...base,
      newUnits: [
        { ...sak, isPrimary: false },
        { ...kg, isPrimary: true },
      ],
      currentStock: 10,
    });
    expect(msg).toContain("stok masih 10");
  });
  it("ganti satuan utama stok 0 tanpa dokumen tertunda -> aman", () => {
    expect(
      productUnitChangeBlocker({
        ...base,
        newUnits: [
          { ...sak, isPrimary: false },
          { ...kg, isPrimary: true },
        ],
      })
    ).toBeNull();
  });
  it("hapus satuan yang dipakai PO tertunda -> ditolak", () => {
    const msg = productUnitChangeBlocker({
      ...base,
      newUnits: [sak],
      pendingPurchaseUnitIds: ["u-kg"],
    });
    expect(msg).toContain("tidak bisa dihapus");
  });
  it("ubah konversi satuan yang dipakai DO tertunda -> ditolak", () => {
    const msg = productUnitChangeBlocker({
      ...base,
      newUnits: [sak, { ...kg, conversionValue: 40 }],
      pendingDeliveryUnitIds: ["u-kg"],
    });
    expect(msg).toContain("Faktor konversi");
  });
  it("hapus satuan yang tidak dipakai dokumen tertunda -> aman", () => {
    expect(productUnitChangeBlocker({ ...base, newUnits: [sak] })).toBeNull();
  });
});

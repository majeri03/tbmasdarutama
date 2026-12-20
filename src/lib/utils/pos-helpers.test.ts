import { describe, it, expect } from "vitest";
import { calculateCart } from "./pos-helpers";
import type { CartItem, POSCustomer } from "@/types/pos";

// Regresi diskon keranjang POS.
// Diskon pelanggan GROSIR/PROYEK dihitung dari subtotal NET (sudah
// bersih diskon item), dan diskon item hanya dikurangkan sekali:
// subtotal kotor - diskon item - diskon customer - diskon tambahan.
// Diskon tambahan dijepit ke [0, sisa subtotal net] dan subtotal baris
// dijepit di 0, sama seperti server (prepareCheckoutItems /
// computeGrandTotal), supaya angka tampil = angka yang disimpan.

function item(over: Partial<CartItem>): CartItem {
  return {
    id: "c-1",
    productId: "p-1",
    productCode: "SMN-001",
    productName: "Semen Tonasa",
    productUnitId: "pu-1",
    unitId: "u-sak",
    unitName: "Sak",
    quantity: 1,
    unitPrice: 100000,
    discount: 0,
    subtotal: 100000,
    originalPrice: 100000,
    availableUnits: [],
    ...over,
  };
}

function grosir(): POSCustomer {
  return { type: "GROSIR" } as unknown as POSCustomer;
}

describe("calculateCart — diskon pelanggan dari subtotal net", () => {
  it("GROSIR 5% dari Rp90.000 net = Rp4.500 (bukan Rp4.000)", () => {
    // 1 item Rp100.000, diskon item Rp10.000 -> subtotal net Rp90.000.
    const result = calculateCart(
      [item({ discount: 10000, subtotal: 90000 })],
      grosir()
    );
    expect(result.subtotal).toBe(100000);
    expect(result.customerDiscount).toBe(4500);
    expect(result.totalDiscount).toBe(10000 + 4500);
    // 100.000 - 10.000 - 4.500 = 85.500 (bukan 75.500).
    expect(result.grandTotal).toBe(85500);
  });

  it("tanpa diskon item, GROSIR 5% dari subtotal penuh", () => {
    const result = calculateCart([item({})], grosir());
    expect(result.customerDiscount).toBe(5000);
    expect(result.grandTotal).toBe(95000);
  });

  it("PROYEK 10% dari subtotal net", () => {
    const result = calculateCart(
      [item({ discount: 20000, subtotal: 80000 })],
      { type: "PROYEK" } as unknown as POSCustomer
    );
    expect(result.customerDiscount).toBe(8000);
    // 100.000 - 20.000 - 8.000 = 72.000 (bukan 52.000).
    expect(result.grandTotal).toBe(72000);
  });
});

describe("calculateCart — jepit diskon", () => {
  it("diskon tambahan negatif dijepit ke 0 (total tidak naik)", () => {
    const result = calculateCart([item({})], null, -5000);
    expect(result.grandTotal).toBe(100000);
    expect(result.totalDiscount).toBe(0);
  });

  it("diskon tambahan melebihi sisa subtotal dijepit (total tidak negatif)", () => {
    const result = calculateCart([item({})], null, 150000);
    expect(result.grandTotal).toBe(0);
    expect(result.totalDiscount).toBe(100000);
  });

  it("diskon item melebihi harga kotor: subtotal baris 0, bukan negatif", () => {
    // subtotal -5000 + discount 105000 = gross 100000; diskon dijepit
    // ke 100000 sehingga subtotal efektif 0.
    const result = calculateCart(
      [item({ discount: 105000, subtotal: -5000 })],
      null
    );
    expect(result.subtotal).toBe(100000);
    expect(result.itemDiscount).toBe(100000);
    expect(result.grandTotal).toBe(0);
  });
});

describe("calculateCart — regresi diskon item tidak dobel", () => {
  it("REGULER dengan diskon item: total hanya berkurang sekali", () => {
    const result = calculateCart(
      [item({ discount: 10000, subtotal: 90000 })],
      { type: "REGULER" } as unknown as POSCustomer
    );
    expect(result.customerDiscount).toBe(0);
    expect(result.grandTotal).toBe(90000);
  });

  it("qty > 1 dengan diskon item dan GROSIR", () => {
    // 2 x 100.000 = 200.000, diskon item 30.000 -> net 170.000,
    // GROSIR 5% = 8.500, total 161.500.
    const result = calculateCart(
      [item({ quantity: 2, discount: 30000, subtotal: 170000 })],
      grosir()
    );
    expect(result.subtotal).toBe(200000);
    expect(result.customerDiscount).toBe(8500);
    expect(result.grandTotal).toBe(161500);
  });

  it("diskon item + customer + tambahan digabung sekali", () => {
    // 100.000 - 10.000 item - 4.500 GROSIR - 5.000 tambahan = 80.500.
    const result = calculateCart(
      [item({ discount: 10000, subtotal: 90000 })],
      grosir(),
      5000
    );
    expect(result.totalDiscount).toBe(10000 + 4500 + 5000);
    expect(result.grandTotal).toBe(80500);
  });
});

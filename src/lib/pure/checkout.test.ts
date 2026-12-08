import { describe, it, expect } from "vitest";
import {
  prepareCheckoutItems,
  computeGrandTotal,
  validatePaymentAndChange,
  toPrimaryQuantity,
  type CheckoutProduct,
} from "./checkout";

const unitNames = new Map([
  ["u-sak", "Sak"],
  ["u-kg", "Kg"],
]);

function semen(): CheckoutProduct {
  return {
    id: "p-semen",
    name: "Semen Tonasa",
    code: "SMN-001",
    currentStock: 100,
    productUnits: [
      { id: "pu-sak", unitId: "u-sak", conversionValue: 1, sellPrice: 80000, isPrimary: true },
      { id: "pu-kg", unitId: "u-kg", conversionValue: 50, sellPrice: 1600, isPrimary: false },
    ],
  };
}

describe("toPrimaryQuantity", () => {
  it("membagi quantity dengan conversionValue", () => {
    expect(toPrimaryQuantity(100, 50)).toBe(2);
    expect(toPrimaryQuantity(2, 1)).toBe(2);
  });
  it("pecahan -> null (bukan dibulatkan diam-diam)", () => {
    expect(toPrimaryQuantity(10, 50)).toBeNull();
    expect(toPrimaryQuantity(1, 50)).toBeNull();
  });
});

describe("prepareCheckoutItems", () => {
  it("menghitung subtotal dari harga master, bukan harga klien", () => {
    const { lines, totalAmount } = prepareCheckoutItems(
      [{ productId: "p-semen", productUnitId: "pu-sak", quantity: 2 }],
      [semen()],
      unitNames
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      qtyPrimary: 2,
      unitPrice: 80000,
      discount: 0,
      subtotal: 160000,
    });
    expect(totalAmount).toBe(160000);
  });

  it("mengonversi Kg ke Sak (100 Kg = 2 Sak)", () => {
    const { lines, qtyPrimaryByProduct } = prepareCheckoutItems(
      [{ productId: "p-semen", productUnitId: "pu-kg", quantity: 100 }],
      [semen()],
      unitNames
    );
    expect(lines[0].qtyPrimary).toBe(2);
    expect(qtyPrimaryByProduct.get("p-semen")).toBe(2);
  });

  it("menolak jumlah pecahan satuan utama (10 Kg = 0,2 Sak)", () => {
    expect(() =>
      prepareCheckoutItems(
        [{ productId: "p-semen", productUnitId: "pu-kg", quantity: 10 }],
        [semen()],
        unitNames
      )
    ).toThrow(/tidak bisa pecahan/);
  });

  it("diskon per item dijepit 0..gross", () => {
    const { lines } = prepareCheckoutItems(
      [
        { productId: "p-semen", productUnitId: "pu-sak", quantity: 1, discount: 999999 },
        { productId: "p-semen", productUnitId: "pu-sak", quantity: 1, discount: -5000 },
      ],
      [semen()],
      unitNames
    );
    expect(lines[0].discount).toBe(80000);
    expect(lines[0].subtotal).toBe(0);
    expect(lines[1].discount).toBe(0);
  });

  it("menolak produk tak dikenal dan satuan produk lain", () => {
    expect(() =>
      prepareCheckoutItems(
        [{ productId: "p-tidak-ada", productUnitId: "pu-sak", quantity: 1 }],
        [semen()],
        unitNames
      )
    ).toThrow(/tidak ditemukan/);
    expect(() =>
      prepareCheckoutItems(
        [{ productId: "p-semen", productUnitId: "pu-milik-produk-lain", quantity: 1 }],
        [semen()],
        unitNames
      )
    ).toThrow(/Satuan tidak valid/);
  });

  it("mengakumulasi qtyPrimary per produk untuk multi-baris", () => {
    const { qtyPrimaryByProduct, totalAmount } = prepareCheckoutItems(
      [
        { productId: "p-semen", productUnitId: "pu-sak", quantity: 2 },
        { productId: "p-semen", productUnitId: "pu-kg", quantity: 50 },
      ],
      [semen()],
      unitNames
    );
    expect(qtyPrimaryByProduct.get("p-semen")).toBe(3);
    expect(totalAmount).toBe(160000 + 80000);
  });
});

describe("computeGrandTotal", () => {
  it("total = subtotal - diskon + pajak, dibulatkan ke rupiah", () => {
    expect(computeGrandTotal(2550, 127.5, 0)).toEqual({
      discount: 128,
      tax: 0,
      grandTotal: 2422,
    });
  });
  it("diskon dijepit 0..totalAmount, pajak minimal 0", () => {
    expect(computeGrandTotal(1000, 5000, -100)).toEqual({
      discount: 1000,
      tax: 0,
      grandTotal: 0,
    });
    expect(computeGrandTotal(1000, -50, 100)).toEqual({
      discount: 0,
      tax: 100,
      grandTotal: 1100,
    });
  });
});

describe("validatePaymentAndChange", () => {
  it("CREDIT untuk UMUM ditolak", () => {
    expect(() =>
      validatePaymentAndChange({
        paymentMethod: "CREDIT",
        customerType: "UMUM",
        grandTotal: 100000,
        paidAmount: 0,
      })
    ).toThrow(/Pelanggan Umum/);
  });
  it("non-CREDIT kurang bayar ditolak", () => {
    expect(() =>
      validatePaymentAndChange({
        paymentMethod: "CASH",
        customerType: "REGULAR",
        grandTotal: 100000,
        paidAmount: 99999,
      })
    ).toThrow(/kurang dari total/);
  });
  it("CREDIT bayar lebih ditolak", () => {
    expect(() =>
      validatePaymentAndChange({
        paymentMethod: "CREDIT",
        customerType: "REGULAR",
        grandTotal: 100000,
        paidAmount: 100001,
      })
    ).toThrow(/melebihi total/);
  });
  it("tunai lunas mengembalikan kembalian; CREDIT kembalian 0", () => {
    expect(
      validatePaymentAndChange({
        paymentMethod: "CASH",
        customerType: "REGULAR",
        grandTotal: 100000,
        paidAmount: 150000,
      })
    ).toEqual({ changeAmount: 50000 });
    expect(
      validatePaymentAndChange({
        paymentMethod: "CREDIT",
        customerType: "REGULAR",
        grandTotal: 100000,
        paidAmount: 40000,
      })
    ).toEqual({ changeAmount: 0 });
  });
});

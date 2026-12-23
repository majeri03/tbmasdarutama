import { describe, it, expect } from "vitest";
import {
  prepareCheckoutItems,
  applySaleEditSnapshots,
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

describe("prepareCheckoutItems — LOG-114 pembulatan rupiah", () => {
  it("subtotal per baris dan totalAmount dibulatkan ke rupiah bulat", () => {
    // Harga bersen: 10.666,67 x 3 = 32.000,01 secara desimal; float
    // bisa menyimpan 32000.00999... — yang tersimpan harus bulat.
    const produk = semen();
    produk.productUnits = [
      {
        id: "pu-sak",
        unitId: "u-sak",
        conversionValue: 1,
        sellPrice: 10666.67,
        isPrimary: true,
      },
    ];
    const { lines, totalAmount } = prepareCheckoutItems(
      [{ productId: "p-semen", productUnitId: "pu-sak", quantity: 3 }],
      [produk],
      unitNames
    );
    expect(Number.isInteger(lines[0].subtotal)).toBe(true);
    expect(lines[0].subtotal).toBe(32000);
    expect(Number.isInteger(totalAmount)).toBe(true);
    expect(totalAmount).toBe(32000);
  });
});

describe("snapshot HPP — SaleItem.buyPrice (LOG-103, audit ronde 3)", () => {
  function semenDenganBeli(): CheckoutProduct {
    return {
      id: "p-semen",
      name: "Semen Tonasa",
      code: "SMN-001",
      currentStock: 100,
      productUnits: [
        // Harga beli primer Sak Rp60.000; Kg sengaja ditulis Rp1.300 (beda
        // dari 60.000/50 = 1.200) supaya ketahuan kalau snapshot salah
        // mengambil harga beli satuan jual apa adanya.
        { id: "pu-sak", unitId: "u-sak", conversionValue: 1, sellPrice: 80000, buyPrice: 60000, isPrimary: true },
        { id: "pu-kg", unitId: "u-kg", conversionValue: 50, sellPrice: 1600, buyPrice: 1300, isPrimary: false },
      ],
    };
  }

  it("satuan primer: buyPrice = harga beli primer", () => {
    const { lines } = prepareCheckoutItems(
      [{ productId: "p-semen", productUnitId: "pu-sak", quantity: 2 }],
      [semenDenganBeli()],
      unitNames
    );
    expect(lines[0].buyPrice).toBe(60000);
  });

  it("satuan eceran: buyPrice = beli primer / conversionValue (DIBAGI)", () => {
    const { lines } = prepareCheckoutItems(
      [{ productId: "p-semen", productUnitId: "pu-kg", quantity: 100 }],
      [semenDenganBeli()],
      unitNames
    );
    // 60.000 / 50 = 1.200 — BUKAN 1.300 (harga beli Kg di master) dan
    // BUKAN 60.000 x 50 (kalau kebalik seperti bug lama LOG-105).
    expect(lines[0].buyPrice).toBe(1200);
  });

  it("tanpa harga beli di master: buyPrice 0 (fallback laporan yang jalan)", () => {
    const { lines } = prepareCheckoutItems(
      [{ productId: "p-semen", productUnitId: "pu-sak", quantity: 1 }],
      [semen()],
      unitNames
    );
    expect(lines[0].buyPrice).toBe(0);
  });
});

describe("applySaleEditSnapshots (edit penjualan tidak me-repricing invoice lama)", () => {
  it("harga master naik: edit tanpa ubah item -> total & HPP tetap lama", () => {
    const product = semen();
    // Master sekarang: Sak Rp90.000, beli Rp70.000 (naik dari 80rb/60rb).
    product.productUnits = product.productUnits.map((u) =>
      u.isPrimary ? { ...u, sellPrice: 90000, buyPrice: 70000 } : u
    );
    const prepared = prepareCheckoutItems(
      [{ productId: "p-semen", productUnitId: product.productUnits[0].id, quantity: 2 }],
      [product],
      unitNames
    );
    expect(prepared.totalAmount).toBe(180000);
    const edited = applySaleEditSnapshots(prepared, [
      { productId: "p-semen", unitId: "u-sak", unitPrice: 80000, buyPrice: 60000 },
    ]);
    expect(edited.totalAmount).toBe(160000);
    expect(edited.lines[0].unitPrice).toBe(80000);
    expect(edited.lines[0].buyPrice).toBe(60000);
  });

  it("qty berubah: tetap harga lama; item baru memakai harga master", () => {
    const product = semen();
    const prepared = prepareCheckoutItems(
      [
        { productId: "p-semen", productUnitId: product.productUnits[0].id, quantity: 3 },
      ],
      [product],
      unitNames
    );
    const edited = applySaleEditSnapshots(prepared, [
      { productId: "p-semen", unitId: "u-sak", unitPrice: 75000, buyPrice: 55000 },
    ]);
    expect(edited.totalAmount).toBe(225000);
    // Tanpa baris lama yang cocok, hasil prepare tidak berubah.
    const fresh = applySaleEditSnapshots(prepared, []);
    expect(fresh.totalAmount).toBe(prepared.totalAmount);
  });
});

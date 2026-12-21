import { describe, it, expect } from "vitest";
import {
  canViewBuyPrice,
  buyPriceForRole,
  withBuyPriceForRole,
  stockStatisticsForRole,
} from "./buy-price-visibility";

describe("canViewBuyPrice", () => {
  it("ADMIN dan SUPER_ADMIN boleh melihat harga beli", () => {
    expect(canViewBuyPrice("ADMIN")).toBe(true);
    expect(canViewBuyPrice("SUPER_ADMIN")).toBe(true);
    expect(canViewBuyPrice("admin")).toBe(true);
  });

  it("KASIR dan role tidak dikenal/kosong tidak boleh", () => {
    expect(canViewBuyPrice("KASIR")).toBe(false);
    expect(canViewBuyPrice("")).toBe(false);
    expect(canViewBuyPrice(null)).toBe(false);
    expect(canViewBuyPrice(undefined)).toBe(false);
    expect(canViewBuyPrice("OWNER")).toBe(false);
  });
});

describe("buyPriceForRole", () => {
  it("KASIR menerima 0, bukan harga beli asli", () => {
    expect(buyPriceForRole("KASIR", 60000)).toBe(0);
    expect(buyPriceForRole("KASIR", "60000")).toBe(0);
    expect(buyPriceForRole(null, 60000)).toBe(0);
  });

  it("ADMIN/SUPER_ADMIN menerima nilai asli sebagai number", () => {
    expect(buyPriceForRole("ADMIN", 60000)).toBe(60000);
    expect(buyPriceForRole("SUPER_ADMIN", "60000.50")).toBe(60000.5);
    // Decimal Prisma punya toString; Number() harus tetap bekerja.
    expect(
      buyPriceForRole("ADMIN", { toString: () => "45000" })
    ).toBe(45000);
  });

  it("nilai kosong/rusak menjadi 0 untuk admin", () => {
    expect(buyPriceForRole("ADMIN", null)).toBe(0);
    expect(buyPriceForRole("ADMIN", undefined)).toBe(0);
    expect(buyPriceForRole("ADMIN", "bukan-angka")).toBe(0);
  });
});

describe("withBuyPriceForRole", () => {
  const unit = {
    id: "pu-1",
    unitId: "u-sak",
    conversionValue: 1,
    buyPrice: 60000,
    sellPrice: 80000,
    isPrimary: true,
  };

  it("satuan produk untuk KASIR: buyPrice 0, field lain utuh", () => {
    const result = withBuyPriceForRole(unit, "KASIR");
    expect(result.buyPrice).toBe(0);
    expect(result.sellPrice).toBe(80000);
    expect(result.id).toBe("pu-1");
    expect(JSON.stringify(result)).not.toContain("60000");
  });

  it("satuan produk untuk ADMIN: buyPrice asli", () => {
    expect(withBuyPriceForRole(unit, "ADMIN").buyPrice).toBe(60000);
    expect(withBuyPriceForRole(unit, "SUPER_ADMIN").buyPrice).toBe(60000);
  });

  it("snapshot HPP item penjualan untuk KASIR ikut tersaring", () => {
    const item = {
      id: "si-1",
      quantity: 2,
      unitPrice: 80000,
      buyPrice: 61234,
      subtotal: 160000,
    };
    const result = withBuyPriceForRole(item, "KASIR");
    expect(result.buyPrice).toBe(0);
    expect(result.unitPrice).toBe(80000);
    expect(JSON.stringify(result)).not.toContain("61234");
  });

  it("tidak mengubah objek asal", () => {
    withBuyPriceForRole(unit, "KASIR");
    expect(unit.buyPrice).toBe(60000);
  });
});

describe("stockStatisticsForRole", () => {
  const statistics = {
    totalProducts: 10,
    totalBuyValue: 5000000,
    totalSellValue: 7000000,
    lowStockCount: 2,
  };

  it("KASIR: totalBuyValue 0, statistik lain utuh", () => {
    const result = stockStatisticsForRole(statistics, "KASIR");
    expect(result.totalBuyValue).toBe(0);
    expect(result.totalSellValue).toBe(7000000);
    expect(result.totalProducts).toBe(10);
    expect(JSON.stringify(result)).not.toContain("5000000");
  });

  it("ADMIN/SUPER_ADMIN: nilai modal asli", () => {
    expect(stockStatisticsForRole(statistics, "ADMIN").totalBuyValue).toBe(
      5000000
    );
    expect(
      stockStatisticsForRole(statistics, "SUPER_ADMIN").totalBuyValue
    ).toBe(5000000);
  });

  it("tidak mengubah objek asal", () => {
    stockStatisticsForRole(statistics, "KASIR");
    expect(statistics.totalBuyValue).toBe(5000000);
  });
});

import { describe, it, expect, vi } from "vitest";

vi.mock("@prisma/client", () => ({}));
vi.mock("next-auth", () => ({}));

import { hasPermission } from "./role";

// Matriks izin yang mengatur tampilnya tombol untuk KASIR (uji live
// 24 Des 2026): tombol tulis master data, batal penjualan, dan
// laporan tidak boleh tampil untuk kasir, sedangkan baca
// penjualan/DO/piutang, POS, buat DO, dan ringkasan dashboard boleh.
const kasir = { user: { id: "kasir-1", role: "KASIR" } };
const admin = { user: { id: "admin-1", role: "ADMIN" } };

describe("izin KASIR untuk tampilan dashboard", () => {
  it("ringkasan dashboard web boleh untuk kasir, dashboard penuh tetap admin", () => {
    expect(hasPermission(kasir, "VIEW_DASHBOARD_STATS")).toBe(true);
    expect(hasPermission(kasir, "VIEW_DASHBOARD")).toBe(false);
    expect(hasPermission(admin, "VIEW_DASHBOARD_STATS")).toBe(true);
  });

  it("tombol tulis master data tertutup untuk kasir", () => {
    for (const permission of [
      "CREATE_PRODUCT",
      "EDIT_PRODUCT",
      "DELETE_PRODUCT",
      "MANAGE_CATEGORIES",
      "MANAGE_UNITS",
      "CREATE_SUPPLIER",
      "EDIT_SUPPLIER",
      "DELETE_SUPPLIER",
      "DELETE_CUSTOMER",
      "VIEW_REPORTS",
    ] as const) {
      expect(hasPermission(kasir, permission)).toBe(false);
      expect(hasPermission(admin, permission)).toBe(true);
    }
  });

  it("batal penjualan tertutup, buat/update status DO terbuka untuk kasir", () => {
    expect(hasPermission(kasir, "CANCEL_SALE")).toBe(false);
    expect(hasPermission(kasir, "CREATE_DELIVERY_ORDER")).toBe(true);
    expect(hasPermission(kasir, "UPDATE_DELIVERY_STATUS")).toBe(true);
    // Terkirim/dibatalkan tetap ADMIN+.
    expect(hasPermission(kasir, "CONFIRM_DELIVERY_ORDER")).toBe(false);
    expect(hasPermission(kasir, "CANCEL_DELIVERY_ORDER")).toBe(false);
  });

  it("keputusan pemilik: kasir tetap baca penjualan/DO/piutang dan pakai POS", () => {
    for (const permission of [
      "ACCESS_POS",
      "VIEW_SALES",
      "CREATE_SALE",
      "VIEW_DELIVERY_ORDERS",
      "VIEW_CUSTOMER_DEBTS",
      "MANAGE_CUSTOMER_DEBTS",
      "CREATE_CUSTOMER",
      "EDIT_CUSTOMER",
    ] as const) {
      expect(hasPermission(kasir, permission)).toBe(true);
    }
  });
});

import { describe, it, expect, vi } from "vitest";

// role.ts mengimpor @prisma/client (belum ter-generate di sandbox ini)
// dan next-auth hanya untuk tipe — di-mock mengikuti pola
// bot-actor.test.ts. Yang diuji adalah matriks PERMISSIONS itu sendiri.
vi.mock("@prisma/client", () => ({}));
vi.mock("next-auth", () => ({}));

import { hasPermission, type Permission } from "./role";

function sessionWithRole(role: string) {
  return { user: { id: "u1", role } };
}

describe("izin KASIR (gerbang stok/DO, 12 Des 2026)", () => {
  const kasir = sessionWithRole("KASIR");

  it.each([
    "ADJUST_STOCK",
    "CONFIRM_DELIVERY_ORDER",
    "CANCEL_DELIVERY_ORDER",
    "EDIT_DELIVERY_ORDER",
    "DELETE_DELIVERY_ORDER",
    "DELETE_STOCK_MOVEMENT",
    "EDIT_SALE",
    "DELETE_CUSTOMER_DEBT",
    "DELETE_SUPPLIER_DEBT",
    "DELETE_DELIVERY_PHOTO",
  ] as Permission[])("KASIR tidak punya %s", (permission) => {
    expect(hasPermission(kasir, permission)).toBe(false);
  });

  // KEPUTUSAN PEMILIK (22 Nov 2026): akses baca KASIR tidak
  // dipersempit — kasir tetap bisa membuat DO, mengubah status ke
  // IN_TRANSIT, dan membaca penjualan/DO/piutang/stok.
  it.each([
    "CREATE_DELIVERY_ORDER",
    "UPDATE_DELIVERY_STATUS",
    "VIEW_SALES",
    "VIEW_DELIVERY_ORDERS",
    "VIEW_CUSTOMER_DEBTS",
    "VIEW_STOCK",
    // KASIR tetap mencatat pembayaran cicilan piutang.
    "MANAGE_CUSTOMER_DEBTS",
  ] as Permission[])("KASIR tetap punya %s", (permission) => {
    expect(hasPermission(kasir, permission)).toBe(true);
  });

  it("ADMIN bisa adjust/confirm/edit DO tapi tidak bisa hapus DO/movement (SUPER_ADMIN saja)", () => {
    const admin = sessionWithRole("ADMIN");
    expect(hasPermission(admin, "ADJUST_STOCK")).toBe(true);
    expect(hasPermission(admin, "CONFIRM_DELIVERY_ORDER")).toBe(true);
    expect(hasPermission(admin, "EDIT_DELIVERY_ORDER")).toBe(true);
    expect(hasPermission(admin, "DELETE_DELIVERY_ORDER")).toBe(false);
    expect(hasPermission(admin, "DELETE_STOCK_MOVEMENT")).toBe(false);
    expect(hasPermission(admin, "DELETE_CUSTOMER_DEBT")).toBe(true);
    expect(hasPermission(admin, "DELETE_SUPPLIER_DEBT")).toBe(true);
    expect(hasPermission(admin, "DELETE_DELIVERY_PHOTO")).toBe(true);
  });

  it("SUPER_ADMIN punya semua izin gerbang di atas", () => {
    const superAdmin = sessionWithRole("SUPER_ADMIN");
    for (const permission of [
      "ADJUST_STOCK",
      "CONFIRM_DELIVERY_ORDER",
      "EDIT_DELIVERY_ORDER",
      "DELETE_DELIVERY_ORDER",
      "DELETE_STOCK_MOVEMENT",
      "EDIT_SALE",
      "DELETE_CUSTOMER_DEBT",
      "DELETE_SUPPLIER_DEBT",
      "DELETE_DELIVERY_PHOTO",
    ] as Permission[]) {
      expect(hasPermission(superAdmin, permission)).toBe(true);
    }
  });
});

import { describe, it, expect, vi } from "vitest";

// Skema mengimpor enum Prisma (belum ter-generate di sandbox) —
// di-mock seperti di idempotency.test.ts.
vi.mock("@prisma/client", () => ({
  PaymentMethod: {
    CASH: "CASH",
    TRANSFER: "TRANSFER",
    QRIS: "QRIS",
    CREDIT: "CREDIT",
    EDC: "EDC",
  },
}));

import { addPaymentSchema } from "./validations/customer-debt.schema";
import { addSupplierPaymentSchema } from "./validations/supplier-debt.schema";

const base = {
  debtId: "debt-1",
  amount: 100_000,
  paymentMethod: "CASH" as const,
  paymentDate: new Date("2026-12-01T10:00:00.000Z"),
};

describe("addPaymentSchema / addSupplierPaymentSchema (FIX AUDIT 9 Des 2026, LOG-309, LOG-311)", () => {
  it.each([
    ["customer", addPaymentSchema],
    ["supplier", addSupplierPaymentSchema],
  ] as const)("(%s) menolak tanggal pembayaran di masa depan", (_label, schema) => {
    const future = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const result = schema.safeParse({ ...base, paymentDate: future });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0].message).toBe(
        "Tanggal pembayaran tidak boleh di masa depan"
      );
    }
  });

  it.each([
    ["customer", addPaymentSchema],
    ["supplier", addSupplierPaymentSchema],
  ] as const)("(%s) menerima tanggal pembayaran hari ini / kemarin", (_label, schema) => {
    expect(schema.safeParse(base).success).toBe(true);
    expect(
      schema.safeParse({
        ...base,
        paymentDate: new Date(Date.now() - 24 * 60 * 60 * 1000),
      }).success
    ).toBe(true);
  });

  it.each([
    ["customer", addPaymentSchema],
    ["supplier", addSupplierPaymentSchema],
  ] as const)("(%s) pesan error berbahasa Indonesia", (_label, schema) => {
    const result = schema.safeParse({ ...base, debtId: "", amount: -5 });
    expect(result.success).toBe(false);
    if (!result.success) {
      const messages = result.error.issues.map((i) => i.message);
      expect(messages).toContain("ID utang wajib diisi");
      expect(messages).toContain("Jumlah harus lebih dari 0");
      expect(messages.join(" ")).not.toMatch(/required|must be|too large/i);
    }
  });

  it.each([
    ["customer", addPaymentSchema],
    ["supplier", addSupplierPaymentSchema],
  ] as const)("(%s) menolak metode CREDIT untuk bayar utang", (_label, schema) => {
    const result = schema.safeParse({ ...base, paymentMethod: "CREDIT" });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0].message).toBe(
        "Pembayaran utang tidak bisa memakai metode CREDIT."
      );
    }
  });
});

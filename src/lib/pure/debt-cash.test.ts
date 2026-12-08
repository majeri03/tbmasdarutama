import { describe, it, expect } from "vitest";
import { debtPaymentCashDetails } from "./debt-cash";

describe("debtPaymentCashDetails (WEB-LOG-01)", () => {
  it("piutang pelanggan CASH -> IN / Pelunasan Piutang", () => {
    expect(
      debtPaymentCashDetails({
        kind: "customer",
        amount: 255000,
        debtNumber: "DEBT-CUST-001",
        paymentNumber: "PAY-000001",
        paymentMethod: "CASH",
      })
    ).toEqual({
      type: "IN",
      category: "Pelunasan Piutang",
      description: "Pelunasan piutang DEBT-CUST-001 (PAY-000001)",
    });
  });
  it("utang supplier CASH -> OUT / Pembayaran Utang Supplier", () => {
    expect(
      debtPaymentCashDetails({
        kind: "supplier",
        amount: 100000,
        debtNumber: "DEBT-SUPP-001",
        paymentNumber: "PAY-000002",
        paymentMethod: "CASH",
      })
    ).toEqual({
      type: "OUT",
      category: "Pembayaran Utang Supplier",
      description: "Pembayaran utang supplier DEBT-SUPP-001 (PAY-000002)",
    });
  });
  it("metode non-tunai TETAP dicatat dengan kategori dibedakan", () => {
    const d = debtPaymentCashDetails({
      kind: "customer",
      amount: 50000,
      debtNumber: "DEBT-CUST-002",
      paymentNumber: "PAY-000003",
      paymentMethod: "TRANSFER",
    });
    expect(d?.type).toBe("IN");
    expect(d?.category).toBe("Pelunasan Piutang (TRANSFER)");
  });
  it("amount 0 / negatif -> tidak ada baris kas", () => {
    expect(
      debtPaymentCashDetails({
        kind: "customer",
        amount: 0,
        debtNumber: "D",
        paymentNumber: "P",
        paymentMethod: "CASH",
      })
    ).toBeNull();
    expect(
      debtPaymentCashDetails({
        kind: "supplier",
        amount: -5,
        debtNumber: "D",
        paymentNumber: "P",
        paymentMethod: "CASH",
      })
    ).toBeNull();
  });
});

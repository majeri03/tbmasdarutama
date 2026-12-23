import { describe, expect, it } from "vitest";
import {
  cleanPointsReason,
  debtPaymentNumberPrefix,
  isProtectedStockMovement,
  latestPageAccessRule,
  nextDebtPaymentNumber,
  shouldIgnoreBarcodeKey,
  witaDateCode,
} from "./anomali-live";

describe("nomor pembayaran piutang (kode tanggal pembayaran sebenarnya)", () => {
  it("memakai tanggal pembayaran, bukan tanggal pembayaran lama", () => {
    // Pembayaran 19 Des 2026 siang WITA; nomor lama membeku di 30 Nov.
    const paidAt = new Date("2026-12-19T07:00:00.000Z");
    expect(nextDebtPaymentNumber(paidAt, ["PAY-20261130005"])).toBe(
      "PAY-20261219-001"
    );
  });

  it("urutan naik dari nomor terbesar pada tanggal yang sama", () => {
    const paidAt = new Date("2026-12-19T07:00:00.000Z");
    expect(
      nextDebtPaymentNumber(paidAt, [
        "PAY-20261219-001",
        "PAY-20261219-003",
        "PAY-20261218-009",
      ])
    ).toBe("PAY-20261219-004");
  });

  it("nomor lama tanpa tanda pisah tetap terbaca urutannya", () => {
    const paidAt = new Date("2026-12-19T07:00:00.000Z");
    expect(nextDebtPaymentNumber(paidAt, ["PAY-20261219005"])).toBe(
      "PAY-20261219-006"
    );
  });

  it("tanggal mengikuti kalender WITA, bukan UTC", () => {
    // 19 Des 17:30 UTC = 20 Des 01:30 WITA.
    const paidAt = new Date("2026-12-19T17:30:00.000Z");
    expect(witaDateCode(paidAt)).toBe("20261220");
    expect(debtPaymentNumberPrefix(paidAt)).toBe("PAY-20261220");
  });
});

describe("movement stok terlindungi", () => {
  it("penjualan/pembelian/pengiriman tidak boleh dihapus", () => {
    for (const ref of [
      "Sale",
      "Sale Edit",
      "Sale Cancellation",
      "POS_SALE",
      "Purchase",
      "WaOrder",
      "DELIVERY_ORDER",
    ]) {
      expect(isProtectedStockMovement(ref)).toBe(true);
    }
  });

  it("adjustment/opname manual boleh dihapus", () => {
    expect(isProtectedStockMovement("Manual Adjustment")).toBe(false);
    expect(isProtectedStockMovement("Stock Opname")).toBe(false);
    expect(isProtectedStockMovement(null)).toBe(false);
    expect(isProtectedStockMovement(undefined)).toBe(false);
  });
});

describe("deteksi barcode POS", () => {
  it("ketikan di kolom isian bukan scan barcode", () => {
    expect(shouldIgnoreBarcodeKey({ tagName: "INPUT" })).toBe(true);
    expect(shouldIgnoreBarcodeKey({ tagName: "TEXTAREA" })).toBe(true);
    expect(shouldIgnoreBarcodeKey({ tagName: "SELECT" })).toBe(true);
    expect(
      shouldIgnoreBarcodeKey({ tagName: "DIV", isContentEditable: true })
    ).toBe(true);
  });

  it("ketikan di luar kolom isian tetap dideteksi sebagai scan", () => {
    expect(shouldIgnoreBarcodeKey({ tagName: "BODY" })).toBe(false);
    expect(shouldIgnoreBarcodeKey(null)).toBe(false);
  });
});

describe("akses halaman terakhir diperbarui", () => {
  it("mengambil baris yang paling baru diubah (Kasir sesudah Admin)", () => {
    const admin = { updatedAt: "2026-11-25T00:00:00.000Z", updatedBy: "A" };
    const kasir = { updatedAt: "2026-12-19T00:00:00.000Z", updatedBy: "B" };
    expect(latestPageAccessRule([admin, kasir])).toBe(kasir);
    expect(latestPageAccessRule([kasir, admin])).toBe(kasir);
  });

  it("baris kosong dilewati", () => {
    const admin = { updatedAt: "2026-11-25T00:00:00.000Z", updatedBy: null };
    expect(latestPageAccessRule([admin, undefined])).toBe(admin);
    expect(latestPageAccessRule([undefined, null])).toBeNull();
  });
});

describe("alasan perubahan poin manual", () => {
  it("wajib diisi minimal 3 karakter", () => {
    expect(cleanPointsReason("")).toBeNull();
    expect(cleanPointsReason("  ")).toBeNull();
    expect(cleanPointsReason("ok")).toBeNull();
    expect(cleanPointsReason(undefined)).toBeNull();
    expect(cleanPointsReason("  koreksi poin  ")).toBe("koreksi poin");
  });
});

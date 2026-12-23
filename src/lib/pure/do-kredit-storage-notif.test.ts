import { describe, expect, it } from "vitest";
import {
  isSaleDeductionMovement,
  manualDeliveryOrderRejection,
} from "./do-manual-guard";
import {
  debtStatusAfterVoid,
  isVoidedPayment,
  reversalPaymentNumber,
  voidedPaymentNotes,
} from "./debt-payment-void";
import { buildCustomerUpdateData } from "./customer-update";
import { cleanupDaysRejection, r2FileDeleteRejection } from "./storage-guard";
import {
  kasirSafeNotificationBody,
  kasirSafeNotificationParams,
  notificationTargetRoles,
  sharedNotificationRolesFor,
} from "./notification-scope";

describe("DO manual", () => {
  const aktif = [{ name: "Semen", isActive: true, deletedAt: null }];

  it("menolak pelanggan UMUM (auto-invoice jadi piutang)", () => {
    expect(
      manualDeliveryOrderRejection({ customerType: "UMUM", products: aktif })
    ).toMatch(/UMUM/);
  });

  it("menolak produk nonaktif dan produk terhapus", () => {
    expect(
      manualDeliveryOrderRejection({
        customerType: "REGULER",
        products: [{ name: "Semen", isActive: false, deletedAt: null }],
      })
    ).toMatch(/nonaktif/);
    expect(
      manualDeliveryOrderRejection({
        customerType: "REGULER",
        products: [{ name: "Semen", isActive: true, deletedAt: new Date() }],
      })
    ).toMatch(/dihapus/);
  });

  it("meloloskan pelanggan bernama + produk aktif", () => {
    expect(
      manualDeliveryOrderRejection({ customerType: "GROSIR", products: aktif })
    ).toBeNull();
  });
});

describe("deteksi potong stok penjualan", () => {
  it("hanya Sale/POS_SALE OUT yang membuktikan potongan awal", () => {
    expect(isSaleDeductionMovement({ type: "OUT", referenceType: "Sale" })).toBe(true);
    expect(isSaleDeductionMovement({ type: "OUT", referenceType: "POS_SALE" })).toBe(true);
    // Adjustment manual ber-referenceId saleId tidak boleh menipu deteksi.
    expect(
      isSaleDeductionMovement({ type: "OUT", referenceType: "Manual Adjustment" })
    ).toBe(false);
    expect(
      isSaleDeductionMovement({ type: "OUT", referenceType: "Stock Opname" })
    ).toBe(false);
    expect(isSaleDeductionMovement({ type: "OUT", referenceType: "Sale Edit" })).toBe(false);
    expect(
      isSaleDeductionMovement({ type: "IN", referenceType: "Sale Cancellation" })
    ).toBe(false);
    expect(isSaleDeductionMovement({ type: "OUT", referenceType: null })).toBe(false);
  });
});

describe("koreksi pembayaran utang", () => {
  it("nomor pembalik deterministik dan terdeteksi", () => {
    expect(reversalPaymentNumber("PAY-000123")).toBe("PAY-REV-PAY-000123");
    expect(
      isVoidedPayment({ paymentNumber: "PAY-REV-PAY-000123", notes: null })
    ).toBe(true);
    expect(isVoidedPayment({ paymentNumber: "PAY-000123", notes: "cicilan" })).toBe(false);
  });

  it("notes asli dipertahankan + tanda koreksi berisi alasan dan pelaku", () => {
    const notes = voidedPaymentNotes({
      originalNotes: "transfer BCA",
      reason: "salah nominal",
      actorId: "user-1",
      at: new Date("2026-12-20T00:00:00Z"),
    });
    expect(notes).toContain("transfer BCA");
    expect(notes).toContain("salah nominal");
    expect(notes).toContain("user-1");
    expect(isVoidedPayment({ paymentNumber: "PAY-000123", notes })).toBe(true);
  });

  it("status sesudah void mengikuti sisa, pembayaran, dan jatuh tempo", () => {
    const now = new Date("2026-12-20T00:00:00Z");
    const future = new Date("2027-01-20T00:00:00Z");
    const past = new Date("2026-12-01T00:00:00Z");
    expect(
      debtStatusAfterVoid({ paidAmount: 0, remainingDebt: 100, dueDate: future, now })
    ).toBe("UNPAID");
    expect(
      debtStatusAfterVoid({ paidAmount: 50, remainingDebt: 50, dueDate: future, now })
    ).toBe("PARTIAL");
    expect(
      debtStatusAfterVoid({ paidAmount: 50, remainingDebt: 50, dueDate: past, now })
    ).toBe("OVERDUE");
    expect(
      debtStatusAfterVoid({ paidAmount: 100, remainingDebt: 0, dueDate: past, now })
    ).toBe("PAID");
  });
});

describe("update pelanggan parsial", () => {
  it("field tak dikirim tidak menimpa data lama", () => {
    expect(buildCustomerUpdateData({ name: "Budi Baru" })).toEqual({
      name: "Budi Baru",
    });
  });

  it("field dikirim kosong berarti dikosongkan, terisi berarti diganti", () => {
    expect(buildCustomerUpdateData({ phone: "", email: "a@b.id" })).toEqual({
      phone: null,
      email: "a@b.id",
    });
  });
});

describe("penjaga storage", () => {
  it("file ACTIVE tidak boleh dihapus, status lain boleh", () => {
    expect(r2FileDeleteRejection("ACTIVE")).toMatch(/masih dipakai/);
    expect(r2FileDeleteRejection("ORPHANED")).toBeNull();
    expect(r2FileDeleteRejection("DELETE_FAILED")).toBeNull();
    expect(r2FileDeleteRejection(null)).toBeNull();
  });

  it("cleanup massal menolak umur di bawah 30 hari termasuk 0", () => {
    expect(cleanupDaysRejection(0)).toMatch(/30/);
    expect(cleanupDaysRejection(29)).not.toBeNull();
    expect(cleanupDaysRejection(30)).toBeNull();
    expect(cleanupDaysRejection(365)).toBeNull();
    expect(cleanupDaysRejection(366)).not.toBeNull();
    expect(cleanupDaysRejection(30.5)).not.toBeNull();
    expect(cleanupDaysRejection(Number.NaN)).not.toBeNull();
  });
});

describe("scope dan isi notifikasi", () => {
  it("role ADMIN tidak lagi menjangkau KASIR", () => {
    expect(notificationTargetRoles("ADMIN")).toEqual(["SUPER_ADMIN", "ADMIN"]);
    expect(notificationTargetRoles("ADMIN")).not.toContain("KASIR");
    expect(notificationTargetRoles(null)).toContain("KASIR");
  });

  it("body sensitif untuk kasir diganti teks umum tanpa nama/nominal", () => {
    const body = kasirSafeNotificationBody(
      "NEW_ORDER",
      "Budi — Invoice #INV-1 (Rp 1.000.000)"
    );
    expect(body).not.toContain("Budi");
    expect(body).not.toContain("1.000.000");
    expect(kasirSafeNotificationBody("DELIVERY_UPDATE", "SJ #DO-1 terkirim")).toBe(
      "SJ #DO-1 terkirim"
    );
  });

  it("params nama/nominal dibuang untuk kasir, id navigasi dipertahankan", () => {
    expect(
      kasirSafeNotificationParams({
        saleId: "s1",
        customerName: "Budi",
        amount: 1000,
      })
    ).toEqual({ saleId: "s1" });
  });

  it("baris bersama yang terlihat: role sendiri + broadcast, SA juga ADMIN", () => {
    expect(sharedNotificationRolesFor("KASIR")).toEqual(["KASIR", null]);
    expect(sharedNotificationRolesFor("SUPER_ADMIN")).toEqual([
      "SUPER_ADMIN",
      null,
      "ADMIN",
    ]);
  });
});

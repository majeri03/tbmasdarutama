import { describe, it, expect } from "vitest";
import { nextInvoiceNumber, invoiceNumberSuffix } from "./invoice-number";

describe("invoiceNumberSuffix", () => {
  it("mengambil suffix numerik terakhir", () => {
    expect(invoiceNumberSuffix("INV-20261207-0042")).toBe(42);
    expect(invoiceNumberSuffix("INV-20261207-10000")).toBe(10000);
    expect(invoiceNumberSuffix("tanpa-angka")).toBeNull();
  });
});

describe("nextInvoiceNumber (WEB-QLT-04)", () => {
  it("hari kosong -> 0001", () => {
    expect(nextInvoiceNumber([], "20261207")).toBe("INV-20261207-0001");
  });
  it("lanjut dari maksimum yang ada", () => {
    expect(
      nextInvoiceNumber(
        ["INV-20261207-0001", "INV-20261207-0042"],
        "20261207"
      )
    ).toBe("INV-20261207-0043");
  });
  it("di atas 9.999/hari: urutan NUMERIK, bukan leksikal", () => {
    // Jebakan leksikal: "9999" > "10000" sebagai string, jadi
    // orderBy invoiceNumber desc yang lama memilih 9999 dan nomor
    // berikutnya tabrakan dengan 10000 yang sudah ada.
    const existing = [
      "INV-20261207-9999",
      "INV-20261207-10000",
      "INV-20261207-10001",
    ];
    expect(nextInvoiceNumber(existing, "20261207")).toBe(
      "INV-20261207-10002"
    );
  });
  it("simulasi >9.999/hari: 10.500 nomor -> berikutnya 10.501", () => {
    const existing = Array.from(
      { length: 10500 },
      (_, i) => `INV-20261207-${String(i + 1).padStart(4, "0")}`
    );
    expect(nextInvoiceNumber(existing, "20261207")).toBe(
      "INV-20261207-10501"
    );
  });
  it("nomor rusak diabaikan, tidak menggagalkan generator", () => {
    expect(
      nextInvoiceNumber(["INV-20261207-0003", "RUSAK", ""], "20261207")
    ).toBe("INV-20261207-0004");
  });
});

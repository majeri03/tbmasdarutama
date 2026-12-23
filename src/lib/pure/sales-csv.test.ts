import { describe, expect, it } from "vitest";
import { buildSalesCsv, csvCell } from "./sales-csv";

describe("CSV penjualan", () => {
  it("kolom sama dengan daftar, tanpa harga beli", () => {
    const csv = buildSalesCsv([
      {
        invoiceNumber: "INV/20261219-0001",
        saleDate: "2026-12-19T04:00:00.000Z",
        customerName: "Budi",
        cashierName: "Kasir A",
        salesmanName: null,
        status: "COMPLETED",
        paymentMethod: "CASH",
        totalAmount: 25000,
        discount: 0,
        tax: 0,
        grandTotal: 25000,
        paidAmount: 50000,
      },
    ]);
    expect(csv).not.toMatch(/harga beli|buyPrice/i);
    expect(csv).toContain("No. Invoice;Tanggal;Customer");
    // 04:00 UTC = 12:00 WITA.
    expect(csv).toContain("INV/20261219-0001;2026-12-19 12:00;Budi;Kasir A;;COMPLETED;CASH;25000;0;0;25000;50000");
  });

  it("sel berisi pemisah/kutip di-escape", () => {
    expect(csvCell('PT; "Maju"')).toBe('"PT; ""Maju"""');
    expect(csvCell(null)).toBe("");
  });

  it("awalan rumus spreadsheet dinetralkan", () => {
    expect(csvCell("=SUM(A1:A2)")).toBe("'=SUM(A1:A2)");
    expect(csvCell("@cmd")).toBe("'@cmd");
  });

  it("daftar kosong tetap berisi header", () => {
    const csv = buildSalesCsv([]);
    expect(csv).toContain("No. Invoice");
    expect(csv.trim().split("\r\n")).toHaveLength(1);
  });
});

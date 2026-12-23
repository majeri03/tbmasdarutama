/**
 * Pembuat CSV penjualan (halaman Penjualan + Laporan Penjualan).
 * Kolomnya sama dengan yang tampil di daftar/laporan — TIDAK ada
 * harga beli, jadi aman diunduh kasir yang memang boleh membaca
 * penjualan. Pemisah titik koma + BOM supaya Excel berbahasa
 * Indonesia membuka kolom dan huruf dengan benar.
 */

export interface SalesCsvRow {
  invoiceNumber: string;
  saleDate: Date | string;
  customerName?: string | null;
  cashierName?: string | null;
  salesmanName?: string | null;
  status?: string | null;
  paymentMethod: string;
  totalAmount?: number | string | null;
  discount?: number | string | null;
  tax?: number | string | null;
  grandTotal: number | string;
  paidAmount?: number | string | null;
}

const HEADERS = [
  "No. Invoice",
  "Tanggal",
  "Customer",
  "Kasir",
  "Salesman",
  "Status",
  "Metode Pembayaran",
  "Subtotal",
  "Diskon",
  "Pajak",
  "Total",
  "Dibayar",
] as const;

/** Satu sel CSV: kutip bila perlu, netralkan awalan rumus spreadsheet. */
export function csvCell(value: string | number | null | undefined): string {
  let text = value === null || value === undefined ? "" : String(value);
  // Sel yang diawali = + - @ bisa dijalankan sebagai rumus oleh
  // spreadsheet (formula injection) — beri awalan apostrof.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[";\n\r]/.test(text)) {
    text = `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function formatDateWita(value: Date | string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  // YYYY-MM-DD HH:mm menurut kalender WITA.
  const wita = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${wita.getUTCFullYear()}-${pad(wita.getUTCMonth() + 1)}-${pad(wita.getUTCDate())} ${pad(wita.getUTCHours())}:${pad(wita.getUTCMinutes())}`;
}

function num(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === "") return "";
  const n = Number(value);
  return Number.isFinite(n) ? String(Math.round(n)) : "";
}

export function buildSalesCsv(rows: SalesCsvRow[]): string {
  const lines = [HEADERS.join(";")];
  for (const row of rows) {
    lines.push(
      [
        csvCell(row.invoiceNumber),
        csvCell(formatDateWita(row.saleDate)),
        csvCell(row.customerName || "Walk-in"),
        csvCell(row.cashierName || ""),
        csvCell(row.salesmanName || ""),
        csvCell(row.status || ""),
        csvCell(row.paymentMethod),
        csvCell(num(row.totalAmount)),
        csvCell(num(row.discount)),
        csvCell(num(row.tax)),
        csvCell(num(row.grandTotal)),
        csvCell(num(row.paidAmount)),
      ].join(";")
    );
  }
  // BOM di awal supaya Excel membaca UTF-8 dengan benar.
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

/** Unduh teks CSV sebagai berkas (hanya dipanggil dari browser). */
export function downloadCsv(filename: string, csv: string): void {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

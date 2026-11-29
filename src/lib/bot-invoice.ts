/**
 * WS-4 (29 Nov 2026) — tipe + helper MURNI untuk invoice bot.
 *
 * Dipakai bersama oleh endpoint gambar (SVG -> PNG via sharp) dan
 * endpoint PDF (jsPDF), supaya keduanya menggambar DATA DAN ELEMEN
 * YANG SAMA dari sumber yang sama (Sale + StoreSetting di DB) —
 * persis seperti template invoice web di src/lib/invoicePdfGenerator.ts
 * (generateInvoiceHtml): kop toko dinamis, nomor, tanggal WITA,
 * pelanggan, tabel item (No, Description, Qty, Price, Gross, %, Disc,
 * Net), terbilang, rekening bank (kecuali surat jalan), total,
 * cara bayar, tanda tangan kasir, dan syarat footer.
 *
 * File ini SENGAJA tidak import prisma / sharp / jsPDF — hanya fungsi
 * murni — supaya logika layout bisa diuji tanpa database dan tanpa
 * build Next.js. Data (Sale + StoreSetting) dimuat oleh route.
 *
 * Yang TIDAK PERNAH masuk ke gambar/PDF: buyPrice, fee salesman
 * (salesmanId / salesmanFeeEnabled / salesmanFeePercent), password,
 * token, atau secret apa pun. Route hanya me-select field yang
 * dipakai di sini.
 */

export type BotInvoiceLayout =
  | "STRUK_KECIL"
  | "INVOICE_BESAR"
  | "SURAT_JALAN"
  | "FAKTUR_NCR";

export interface BotInvoiceItem {
  name: string;
  code: string;
  quantity: number;
  unitName: string;
  unitPrice: number;
  discount: number;
  subtotal: number;
}

export interface BotInvoiceSale {
  invoiceNumber: string;
  /** Date dari Prisma (atau string ISO). */
  saleDate: Date | string;
  totalAmount: number;
  discount: number;
  tax: number;
  grandTotal: number;
  paidAmount: number;
  changeAmount: number;
  paymentMethod: string;
  status: string;
  customer: { name: string; phone: string | null; address: string | null } | null;
  /** Nama kasir (relasi Sale.cashier.name). */
  cashierName: string;
  items: BotInvoiceItem[];
}

export interface BotInvoiceStore {
  name: string;
  tagline: string | null;
  address: string | null;
  phone: string | null;
  /** URL logo toko dari StoreSetting (R2). Diambil saat request oleh
   *  fetchStoreLogo (bot-invoice-logo.ts) — TIDAK disimpan sebagai
   *  data URI di sini, supaya tiap request selalu memakai logo
   *  terbaru dari pengaturan toko. */
  logoUrl: string | null;
  bankName: string | null;
  bankAccount: string | null;
  bankHolder: string | null;
  layoutType: BotInvoiceLayout | string | null;
  showHeader: boolean;
  /** Sama seperti template web (invoicePdfGenerator.ts): logo hanya
   *  tampil bila pengaturan "Tampilkan Logo" aktif DAN logoUrl ada. */
  showLogo: boolean;
  showCustomerInfo: boolean;
  showPaymentInfo: boolean;
  showSignature: boolean;
  showFooter: boolean;
  footerTerms: string | null;
}

/** Store kosong (tidak ada baris StoreSetting) — sama seperti fallback
 *  getStoreSettings() di invoicePdfGenerator.ts: string kosong, BUKAN
 *  data toko rekaan. Template menampilkan "Data toko belum diisi". */
export const EMPTY_BOT_INVOICE_STORE: BotInvoiceStore = {
  name: "",
  tagline: null,
  address: null,
  phone: null,
  logoUrl: null,
  bankName: null,
  bankAccount: null,
  bankHolder: null,
  layoutType: "INVOICE_BESAR",
  showHeader: true,
  showLogo: true,
  showCustomerInfo: true,
  showPaymentInfo: true,
  showSignature: true,
  showFooter: true,
  footerTerms: null,
};

export const PAYMENT_LABEL: Record<string, string> = {
  CASH: "Tunai",
  TRANSFER: "Transfer",
  CREDIT: "Piutang",
  DEBIT_CARD: "Kartu Debit",
  QRIS: "QRIS",
};

export function paymentLabel(method: string): string {
  return PAYMENT_LABEL[method] ?? method;
}

/** "Rp 78.000" — format yang sama dengan template web. */
export function formatRupiah(n: number): string {
  const v = Number.isFinite(n) ? Math.round(n) : 0;
  return "Rp " + v.toLocaleString("id-ID");
}

/** "29/11/2026" WITA — sama seperti template web. */
export function formatDateWita(d: Date | string): string {
  const date = typeof d === "string" ? new Date(d) : d;
  return date.toLocaleDateString("id-ID", {
    timeZone: "Asia/Makassar",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

/** Nama toko untuk kop; kosong -> "Data toko belum diisi" (template web). */
export function displayStoreName(store: BotInvoiceStore): string {
  return (store.name || "").trim() || "Data toko belum diisi";
}

/** Layout yang dipakai; kosong / tidak dikenal -> INVOICE_BESAR
 *  (sama seperti generateInvoiceHtml). */
export function resolveLayout(store: BotInvoiceStore): BotInvoiceLayout {
  const t = store.layoutType;
  if (
    t === "STRUK_KECIL" ||
    t === "INVOICE_BESAR" ||
    t === "SURAT_JALAN" ||
    t === "FAKTUR_NCR"
  ) {
    return t;
  }
  return "INVOICE_BESAR";
}

/** Blok rekening tampil kalau toko sudah menyimpan nomor rekening
 *  (metode bayar apa pun) — bukan hanya TRANSFER. Surat jalan tidak
 *  pernah menampilkan rekening (template SURAT_JALAN tidak punya
 *  blok bank sama sekali). */
export function hasBankInfo(store: BotInvoiceStore): boolean {
  return Boolean((store.bankAccount || "").trim());
}

/** Escape teks dari DB untuk SVG/XML (& < > " '). */
export function escapeXml(s: unknown): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Terbilang rupiah — SALINAN logika numberToTerbilang /
 * getTerbilangRupiah dari src/lib/invoicePdfGenerator.ts (hasil sama),
 * disalin ke sini supaya modul ini tidak perlu import file itu
 * (file itu import prisma — rantai import yang tidak dibutuhkan
 * jalur render, dan menghambat pengujian tanpa database).
 */
function numberToTerbilang(num: number): string {
  const units = [
    "", "Satu", "Dua", "Tiga", "Empat", "Lima", "Enam", "Tujuh",
    "Delapan", "Sembilan", "Sepuluh", "Sebelas",
  ];
  if (num < 12) return units[num];
  if (num < 20) return numberToTerbilang(num - 10) + " Belas";
  if (num < 100)
    return numberToTerbilang(Math.floor(num / 10)) + " Puluh " + numberToTerbilang(num % 10);
  if (num < 200) return "Seratus " + numberToTerbilang(num - 100);
  if (num < 1000)
    return numberToTerbilang(Math.floor(num / 100)) + " Ratus " + numberToTerbilang(num % 100);
  if (num < 2000) return "Seribu " + numberToTerbilang(num - 1000);
  if (num < 1000000)
    return numberToTerbilang(Math.floor(num / 1000)) + " Ribu " + numberToTerbilang(num % 1000);
  if (num < 1000000000)
    return numberToTerbilang(Math.floor(num / 1000000)) + " Juta " + numberToTerbilang(num % 1000000);
  return num.toString();
}

export function getTerbilangRupiah(num: number): string {
  try {
    const raw = numberToTerbilang(Math.floor(num));
    if (!raw) return "Nol Rupiah";
    return (raw + " Rupiah").replace(/\s+/g, " ").trim();
  } catch {
    return "-";
  }
}

/**
 * Bungkus teks ke beberapa baris berdasarkan perkiraan lebar karakter
 * DejaVu Sans (font yang dibundel: rata-rata ~0.58em per karakter,
 * tebal ~0.62em — sengaja konservatif supaya teks tidak meluber dari
 * kolom). Maks. `maxLines` baris; kelebihan dipotong dengan "…".
 * Dipakai SVG (librsvg tidak punya word-wrap) dan PDF.
 */
export function wrapText(
  text: string,
  maxWidthPx: number,
  fontSize: number,
  bold = false,
  maxLines = 2
): string[] {
  const clean = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!clean) return [""];
  const charW = fontSize * (bold ? 0.62 : 0.58);
  const maxChars = Math.max(4, Math.floor(maxWidthPx / charW));
  const words = clean.split(" ");
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const next = cur ? cur + " " + w : w;
    if (next.length <= maxChars) {
      cur = next;
    } else {
      if (cur) lines.push(cur);
      // Kata tunggal yang lebih panjang dari kolom: potong per karakter.
      if (w.length > maxChars) {
        let rest = w;
        while (rest.length > maxChars) {
          lines.push(rest.slice(0, maxChars));
          rest = rest.slice(maxChars);
        }
        cur = rest;
      } else {
        cur = w;
      }
      if (lines.length >= maxLines) break;
    }
  }
  if (lines.length < maxLines && cur) lines.push(cur);
  if (lines.length > maxLines) lines.splice(maxLines);
  // Masih ada sisa teks yang tidak muat -> beri "…" di baris terakhir.
  const joined = lines.join(" ");
  if (joined.length < clean.length && lines.length > 0) {
    const last = lines[lines.length - 1];
    lines[lines.length - 1] =
      last.length > 1 ? last.slice(0, -1) + "…" : last + "…";
  }
  return lines.length ? lines : [""];
}

/**
 * Nama file dari nomor invoice — sanitasi karakter aneh supaya aman
 * dipakai di header Content-Disposition (nomor invoice normal
 * "INV-20261129-0001" tidak berubah).
 */
export function sanitizeInvoiceFilename(invoiceNumber: string): string {
  const safe = String(invoiceNumber || "invoice").replace(/[^A-Za-z0-9._-]+/g, "-");
  return safe.replace(/^-+|-+$/g, "") || "invoice";
}

/** Prefix nama file mengikuti pola download web (SaleInvoicePDF.tsx):
 *  SuratJalan- / Faktur- / Invoice- / Struk-. */
export function invoiceFilePrefix(layout: BotInvoiceLayout): string {
  if (layout === "SURAT_JALAN") return "SuratJalan";
  if (layout === "FAKTUR_NCR") return "Faktur";
  if (layout === "STRUK_KECIL") return "Struk";
  return "Invoice";
}

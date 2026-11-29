/**
 * WS-4 (29 Nov 2026) — invoice bot sebagai GAMBAR PNG.
 *
 * PRIORITAS UTAMA v2.9.2 (permintaan Jery 29 Nov 20:07 WITA): pengguna
 * di grup TIDAK MAU download file di WhatsApp (takut penipuan) — jadi
 * invoice harus tampil LANGSUNG sebagai gambar di chat. Endpoint-nya
 * GET /api/bot/invoices/[id]/image (lihat route.ts di sebelah).
 *
 * Cara kerja — SVG + sharp, TANPA browser:
 * 1. Invoice dibangun sebagai string SVG dari data Sale + StoreSetting
 *    yang sama dengan template web (src/lib/invoicePdfGenerator.ts):
 *    kop toko, nomor, tanggal WITA, pelanggan, tabel item, terbilang,
 *    rekening bank (kecuali surat jalan), total, cara bayar, tanda
 *    tangan, syarat footer. Layout mengikuti store.invoiceLayoutType
 *    (INVOICE_BESAR / FAKTUR_NCR / SURAT_JALAN / STRUK_KECIL).
 * 2. sharp (sudah dependensi transitif Next.js; di sini dijadikan
 *    dependensi langsung di package.json) me-render SVG jadi PNG
 *    lebar 1100px (struk 640px) — tajam dan terbaca di HP.
 * 3. JANGAN pakai puppeteer / browser headless (dihapus saat pentest),
 *    JANGAN pakai html2canvas server-side (butuh DOM).
 *
 * FONT — jebakan terbesar jalur ini, dibuktikan dengan riset + uji:
 * sharp me-render teks SVG lewat librsvg + fontconfig, dan fontconfig
 * HANYA melihat font sistem. Di Vercel TIDAK ADA font sistem, jadi
 * tanpa persiapan, PNG ter-render VALID tapi teksnya KOSONG (tanpa
 * error — gagal diam-diam). librsvg juga MENGABAIKAN @font-face di
 * dalam SVG (font base64 tidak dibaca), jadi embed font di SVG TIDAK
 * bisa. Solusi yang dipakai: font DejaVu Sans dibundel di folder
 * repo `fonts/` + `fonts/fonts.conf`, dan env FONTCONFIG_PATH di-set
 * runtime ke folder itu SEBELUM render pertama (lihat
 * applyInvoiceFontConfig). Route memeriksa keberadaan file font dan
 * mengembalikan 500 yang jelas kalau hilang — JANGAN PERNAH mengirim
 * gambar kosong ke grup.
 */
import sharp from "sharp";
import fs from "node:fs";
import path from "node:path";
import {
  BotInvoiceLayout,
  BotInvoiceSale,
  BotInvoiceStore,
  displayStoreName,
  escapeXml,
  formatDateWita,
  formatRupiah,
  getTerbilangRupiah,
  hasBankInfo,
  paymentLabel,
  resolveLayout,
  wrapText,
} from "./bot-invoice";
import type { BotInvoiceLogo } from "./bot-invoice-logo";

const FONT_FAMILY = "DejaVu Sans";
const FONT_FILES = ["DejaVuSans.ttf", "DejaVuSans-Bold.ttf", "fonts.conf"];

/** Folder font di root repo (bukan public/ — file public/ disajikan
 *  lewat CDN dan tidak ada di bundle fungsi serverless). */
export function invoiceFontsDir(): string {
  return path.join(process.cwd(), "fonts");
}

/** Cek file font + fonts.conf ada. Dipakai route sebelum render. */
export function checkInvoiceFonts(): { ok: boolean; missing: string[] } {
  const dir = invoiceFontsDir();
  const missing = FONT_FILES.filter((f) => !fs.existsSync(path.join(dir, f)));
  return { ok: missing.length === 0, missing };
}

let fontConfigApplied = false;

/**
 * Arahkan fontconfig ke font bundel. HARUS dipanggil sebelum render
 * sharp pertama di proses ini (fontconfig dibaca saat pertama kali
 * dipakai). Kalau env sudah di-set deployer, jangan timpa.
 * Kalau file font hilang, JANGAN set env — route akan 500.
 */
export function applyInvoiceFontConfig(): void {
  if (fontConfigApplied) return;
  fontConfigApplied = true;
  const { ok } = checkInvoiceFonts();
  if (!ok) return;
  if (!process.env.FONTCONFIG_PATH) {
    process.env.FONTCONFIG_PATH = invoiceFontsDir();
  }
}

// ---------------------------------------------------------------------------
// Builder SVG — A4 (INVOICE_BESAR / FAKTUR_NCR / SURAT_JALAN)
// ---------------------------------------------------------------------------

const A4_W = 1100;
const A4_M = 40; // margin kiri/kanan
const A4_R = A4_W - A4_M; // tepi kanan konten (1060)

function svgText(
  x: number,
  y: number,
  size: number,
  content: string,
  opts: {
    bold?: boolean;
    italic?: boolean;
    fill?: string;
    anchor?: "start" | "middle" | "end";
  } = {}
): string {
  const a = opts.anchor ?? "start";
  const w = opts.bold ? ' font-weight="bold"' : "";
  const i = opts.italic ? ' font-style="italic"' : "";
  const f = opts.fill ? ` fill="${opts.fill}"` : "";
  return `<text x="${x}" y="${y}" font-family="${FONT_FAMILY}" font-size="${size}"${w}${i}${f} text-anchor="${a}">${content}</text>`;
}

function svgLine(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  width = 2,
  dash?: string
): string {
  const d = dash ? ` stroke-dasharray="${dash}"` : "";
  return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#000000" stroke-width="${width}"${d}/>`;
}

/** Kolom tabel A4 invoice (lebar konten 1020, x 40..1060).
 *  Font tabel 18px: "Rp 1.300.000" butuh ~130px — kolom uang 130px
 *  supaya tidak saling menempel (diuji: font 21px di lebar 1000px
 *  membuat Price/Gross/Disc/Net bertumpuk). */
const COL = {
  no: { x: 40, cx: 58, w: 36 },
  desc: { x: 84, w: 260 },
  qty: { x: 352, cx: 392, w: 80 },
  price: { x: 440, rx: 570, w: 130 },
  gross: { x: 578, rx: 708, w: 130 },
  pct: { x: 716, cx: 734, w: 36 },
  disc: { x: 760, rx: 890, w: 130 },
  net: { x: 898, rx: 1060, w: 162 },
};

function buildA4Svg(
  sale: BotInvoiceSale,
  store: BotInvoiceStore,
  layout: BotInvoiceLayout,
  logo?: BotInvoiceLogo | null
): { svg: string; width: number; height: number } {
  const isDo = layout === "SURAT_JALAN";
  const isNcr = layout === "FAKTUR_NCR";
  const p: string[] = [];
  let y = 24;

  const storeName = displayStoreName(store);
  const title = isDo ? "SURAT JALAN" : isNcr ? "FAKTUR" : "INVOICE";
  const dateStr = formatDateWita(sale.saleDate);

  // ---- Kop ----
  const headerTop = y;
  let leftBottom = y;
  let rightBottom = y;
  if (store.showHeader) {
    // Logo toko (template web: 64x64 object-fit contain, di kiri nama).
    // Tinggi 64px pada skala SVG 1100; lebar mengikuti rasio aspek,
    // dibatasi 220px supaya nama toko tidak terdorong terlalu jauh.
    // Bila tidak ada logo (atau showLogo mati), kop tetap teks saja.
    const LOGO_H = 64;
    let logoW = 0;
    if (logo) {
      const aspect = logo.width / logo.height;
      logoW = Math.min(220, Math.round(LOGO_H * aspect));
    }
    const textX = A4_M + (logoW > 0 ? logoW + 16 : 0);
    const addrW = Math.max(200, 520 - (logoW > 0 ? logoW + 16 : 0));
    if (logoW > 0 && logo) {
      p.push(
        `<image x="${A4_M}" y="${headerTop}" width="${logoW}" height="${LOGO_H}" href="${logo.dataUri}" xlink:href="${logo.dataUri}" preserveAspectRatio="xMidYMid meet"/>`
      );
    }
    p.push(svgText(textX, y + 34, 34, escapeXml(storeName), { bold: true }));
    leftBottom = y + 34;
    if (logoW > 0) leftBottom = Math.max(leftBottom, headerTop + LOGO_H);
    if (store.address) {
      for (const ln of wrapText(store.address, addrW, 21, false, 2)) {
        leftBottom += 30;
        p.push(svgText(textX, leftBottom, 21, escapeXml(ln), { fill: "#374151" }));
      }
    }
    if (store.phone) {
      leftBottom += 28;
      p.push(svgText(textX, leftBottom, 21, escapeXml("Telp: " + store.phone), { fill: "#374151" }));
    }
    p.push(svgText(A4_R, y + 36, 36, title, { bold: true, anchor: "end" }));
    rightBottom = y + 36;
    const meta: Array<[string, string]> = isDo
      ? [
          ["No. Dokumen", "DO-" + sale.invoiceNumber],
          ["No. Ref POS", "#" + sale.invoiceNumber],
          ["Tanggal", dateStr],
        ]
      : [
          ["Number", sale.invoiceNumber],
          ["Date", dateStr],
          ["Payment", paymentLabel(sale.paymentMethod)],
          ["Cashier", sale.cashierName || "-"],
        ];
    for (const [label, value] of meta) {
      rightBottom += 27;
      p.push(
        svgText(A4_R, rightBottom, 20, escapeXml(label + " : " + value), { anchor: "end" })
      );
    }
    const headerBottom = Math.max(leftBottom, rightBottom) + 14;
    if (layout === "INVOICE_BESAR") {
      // Kotak 2px mengelilingi kop (template INVOICE_BESAR). Kotak
      // berakhir 6px di bawah teks terakhir; judul di bawahnya mulai
      // 34px di bawah headerBottom supaya tepi kotak tidak memotong
      // huruf (diuji: jeda 22px masih memotong "CUSTOMER INFO").
      p.push(
        `<rect x="28" y="${headerTop - 8}" width="1044" height="${headerBottom - headerTop + 14}" fill="none" stroke="#000000" stroke-width="2"/>`
      );
      y = headerBottom + 34;
    } else {
      // FAKTUR_NCR & SURAT_JALAN: hanya garis bawah kop.
      p.push(svgLine(A4_M, headerBottom, A4_R, headerBottom, 3));
      y = headerBottom + 30;
    }
  }

  // ---- Info pelanggan / tujuan pengiriman ----
  if (store.showCustomerInfo) {
    if (isDo) {
      p.push(svgText(A4_M, y, 21, "TUJUAN PENGIRIMAN", { bold: true }));
      y += 34;
      const c = sale.customer;
      // Nama dibuat tebal: label polos + nama dalam <tspan bold>.
      p.push(
        `<text x="${A4_M}" y="${y}" font-family="${FONT_FAMILY}" font-size="21">Nama Penerima : <tspan font-weight="bold">${escapeXml(c?.name ?? "Umum")}</tspan></text>`
      );
      y += 30;
      const addrLines = wrapText(c?.address ?? "-", 880, 21, false, 2);
      addrLines.forEach((ln, li) => {
        p.push(svgText(A4_M, y, 21, escapeXml((li === 0 ? "Alamat Kirim : " : "") + ln)));
        y += 28;
      });
      if (c?.phone) {
        p.push(svgText(A4_M, y, 21, escapeXml("No. Telepon : " + c.phone)));
        y += 30;
      }
      y += 8;
    } else {
      p.push(svgText(A4_M, y, 21, "CUSTOMER INFO", { bold: true }));
      y += 34;
      const c = sale.customer;
      p.push(
        `<text x="${A4_M}" y="${y}" font-family="${FONT_FAMILY}" font-size="21">Customer : <tspan font-weight="bold">${escapeXml(c?.name ?? "Umum")}</tspan></text>`
      );
      y += 30;
      if (c?.phone) {
        p.push(svgText(A4_M, y, 21, escapeXml("Phone : " + c.phone)));
        y += 28;
      }
      if (c?.address) {
        const addrLines = wrapText(c.address, 880, 21, false, 2);
        addrLines.forEach((ln, li) => {
          p.push(svgText(A4_M, y, 21, escapeXml((li === 0 ? "Address : " : "") + ln)));
          y += 28;
        });
      }
      y += 6;
    }
  }

  // ---- Tabel item ----
  const tableTop = y;
  p.push(`<rect x="${A4_M}" y="${tableTop}" width="1020" height="44" fill="#111827"/>`);
  const hy = tableTop + 29;
  if (isDo) {
    p.push(svgText(58, hy, 20, "No", { bold: true, fill: "#FFFFFF", anchor: "middle" }));
    p.push(svgText(104, hy, 20, "Nama Barang / Deskripsi", { bold: true, fill: "#FFFFFF" }));
    p.push(svgText(764, hy, 20, "Kuantitas", { bold: true, fill: "#FFFFFF", anchor: "middle" }));
    p.push(svgText(1060, hy, 20, "Keterangan", { bold: true, fill: "#FFFFFF", anchor: "end" }));
  } else {
    p.push(svgText(COL.no.cx, hy, 20, "No", { bold: true, fill: "#FFFFFF", anchor: "middle" }));
    p.push(svgText(COL.desc.x, hy, 20, "Description", { bold: true, fill: "#FFFFFF" }));
    p.push(svgText(COL.qty.cx, hy, 20, "Qty", { bold: true, fill: "#FFFFFF", anchor: "middle" }));
    p.push(svgText(COL.price.rx, hy, 20, "Price", { bold: true, fill: "#FFFFFF", anchor: "end" }));
    p.push(svgText(COL.gross.rx, hy, 20, "Gross", { bold: true, fill: "#FFFFFF", anchor: "end" }));
    p.push(svgText(COL.pct.cx, hy, 20, "%", { bold: true, fill: "#FFFFFF", anchor: "middle" }));
    p.push(svgText(COL.disc.rx, hy, 20, "Disc", { bold: true, fill: "#FFFFFF", anchor: "end" }));
    p.push(svgText(COL.net.rx, hy, 20, "Net", { bold: true, fill: "#FFFFFF", anchor: "end" }));
  }
  y = tableTop + 44;
  sale.items.forEach((item, i) => {
    const nameLines = wrapText(item.name, isDo ? 576 : COL.desc.w, 18, true, 2);
    const rowH = nameLines.length > 1 ? 72 : 52;
    if (i % 2 === 1) {
      p.push(`<rect x="${A4_M}" y="${y}" width="1020" height="${rowH}" fill="#F9FAFB"/>`);
    }
    const midY = y + Math.floor(rowH / 2) + 6;
    const nameY = y + 22;
    const codeY = y + 22 + nameLines.length * 20;
    if (isDo) {
      p.push(svgText(58, midY, 18, String(i + 1), { anchor: "middle" }));
      nameLines.forEach((ln, li) => {
        p.push(svgText(104, nameY + li * 20, 18, escapeXml(ln), { bold: true }));
      });
      p.push(
        svgText(104, codeY, 16, escapeXml(item.code), { fill: "#6B7280" })
      );
      p.push(
        svgText(764, midY, 18, escapeXml(`${item.quantity} ${item.unitName}`), { anchor: "middle" })
      );
      p.push(svgText(1060, midY, 18, "-", { fill: "#6B7280", anchor: "end", italic: true }));
    } else {
      const gross = item.quantity * item.unitPrice;
      const pct = item.discount > 0 && gross > 0 ? Math.round((item.discount / gross) * 100) : 0;
      p.push(svgText(COL.no.cx, midY, 18, String(i + 1), { anchor: "middle" }));
      nameLines.forEach((ln, li) => {
        p.push(svgText(COL.desc.x, nameY + li * 20, 18, escapeXml(ln), { bold: true }));
      });
      p.push(
        svgText(COL.desc.x, codeY, 16, escapeXml(item.code), { fill: "#6B7280" })
      );
      p.push(
        svgText(COL.qty.cx, midY, 18, escapeXml(`${item.quantity} ${item.unitName}`), { anchor: "middle" })
      );
      p.push(svgText(COL.price.rx, midY, 18, formatRupiah(item.unitPrice), { anchor: "end" }));
      p.push(svgText(COL.gross.rx, midY, 18, formatRupiah(gross), { anchor: "end" }));
      p.push(svgText(COL.pct.cx, midY, 18, pct + "%", { anchor: "middle" }));
      p.push(
        svgText(COL.disc.rx, midY, 18, item.discount > 0 ? formatRupiah(item.discount) : "Rp 0", {
          anchor: "end",
          fill: item.discount > 0 ? "#DC2626" : undefined,
        })
      );
      p.push(svgText(COL.net.rx, midY, 18, formatRupiah(item.subtotal), { bold: true, anchor: "end" }));
    }
    y += rowH;
  });
  p.push(svgLine(A4_M, y, A4_R, y, 2));
  y += 30;

  if (isDo) {
    // Catatan + 3 tanda tangan (template SURAT_JALAN).
    p.push(
      svgText(
        A4_M, y, 19,
        escapeXml("* Harap periksa barang kiriman dengan seksama sebelum menandatangani surat jalan ini."),
        { fill: "#4B5563", italic: true }
      )
    );
    y += 64;
    const sigs: Array<[string, string]> = [
      ["Diterima Oleh,", "( Pelanggan )"],
      ["Pengirim / Sopir,", "( Sopir )"],
      ["Hormat Kami,", "( " + (sale.cashierName || "Authorized") + " )"],
    ];
    const centers = [200, 500, 800];
    sigs.forEach(([label, name], idx) => {
      const cx = centers[idx];
      p.push(svgText(cx, y, 21, label, { anchor: "middle" }));
      p.push(svgLine(cx - 80, y + 58, cx + 80, y + 58, 1));
      p.push(svgText(cx, y + 84, 21, escapeXml(name), { bold: true, anchor: "middle" }));
    });
    y += 110;
  } else {
    // ---- Bawah: kiri terbilang + bank + tanda tangan; kanan total ----
    // rightX 700: label "Grand Total" (22px tebal) berakhir ~856,
    // nilai mulai ~880 — tanpa jarak ini keduanya menempel.
    const leftX = A4_M;
    const leftW = 620;
    const rightX = 700;
    let leftY = y;
    let rightY = y;

    // Terbilang (label tebal + nilai miring; baris lanjutan rata kiri).
    const terbilang = getTerbilangRupiah(sale.grandTotal);
    const tbLines = wrapText(terbilang, leftW - 140, 21, false, 4);
    p.push(
      `<text x="${leftX}" y="${leftY}" font-family="${FONT_FAMILY}" font-size="21"><tspan font-weight="bold">Terbilang:</tspan><tspan dx="8" font-style="italic">${escapeXml(tbLines[0] ?? "")}</tspan></text>`
    );
    leftY += 28;
    for (let i = 1; i < tbLines.length; i++) {
      p.push(svgText(leftX, leftY, 21, escapeXml(tbLines[i]), { italic: true }));
      leftY += 28;
    }

    if (store.showPaymentInfo && hasBankInfo(store)) {
      leftY += 16;
      p.push(svgText(leftX, leftY, 21, "REKENING BANK:", { bold: true }));
      leftY += 30;
      p.push(svgText(leftX, leftY, 21, escapeXml(store.bankName ?? "")));
      leftY += 28;
      p.push(
        `<text x="${leftX}" y="${leftY}" font-family="${FONT_FAMILY}" font-size="21">A/C: <tspan font-weight="bold">${escapeXml(store.bankAccount ?? "")}</tspan></text>`
      );
      leftY += 28;
      p.push(
        `<text x="${leftX}" y="${leftY}" font-family="${FONT_FAMILY}" font-size="21">A/N: <tspan font-weight="bold">${escapeXml(store.bankHolder ?? "")}</tspan></text>`
      );
      leftY += 28;
    }

    // Total kanan.
    const totals: Array<{ label: string; value: string; bold?: boolean; size?: number; fill?: string }> = [
      { label: "Gross Total", value: formatRupiah(sale.totalAmount) },
      { label: "Discount", value: "(" + formatRupiah(sale.discount) + ")", fill: "#DC2626" },
      { label: "Tax", value: formatRupiah(sale.tax) },
    ];
    for (const t of totals) {
      p.push(svgText(rightX, rightY, 22, t.label, { bold: true }));
      p.push(svgText(A4_R, rightY, 22, t.value, { anchor: "end", fill: t.fill }));
      rightY += 32;
    }
    p.push(svgLine(rightX, rightY - 8, A4_R, rightY - 8, 2));
    p.push(svgText(rightX, rightY + 22, 22, "Grand Total", { bold: true }));
    p.push(svgText(A4_R, rightY + 22, 22, formatRupiah(sale.grandTotal), { bold: true, anchor: "end" }));
    rightY += 54;
    p.push(svgText(rightX, rightY, 22, "Paid", { bold: true }));
    p.push(svgText(A4_R, rightY, 22, formatRupiah(sale.paidAmount), { anchor: "end" }));
    rightY += 32;
    p.push(svgText(rightX, rightY, 22, "Change", { bold: true }));
    p.push(svgText(A4_R, rightY, 22, formatRupiah(sale.changeAmount), { bold: true, anchor: "end", fill: "#059669" }));
    rightY += 32;

    // Tanda tangan: bawah kolom kiri, rata kanan kolom kiri (template web).
    const sigY = Math.max(leftY, rightY) + 40;
    if (store.showSignature) {
      p.push(svgText(660, sigY, 21, "Hormat Kami,", { anchor: "end" }));
      p.push(
        `<text x="660" y="${sigY + 30}" font-family="${FONT_FAMILY}" font-size="21" font-weight="bold" text-anchor="end" text-decoration="underline">${escapeXml(sale.cashierName || "Authorized")}</text>`
      );
      p.push(svgText(660, sigY + 56, 17, "Authorized Signature", { anchor: "end", fill: "#4B5563" }));
      y = sigY + 80;
    } else {
      y = Math.max(leftY, rightY) + 20;
    }

    // Syarat footer.
    if (store.showFooter) {
      const terms = (store.footerTerms || "Barang yang sudah dibeli tidak dapat ditukar atau dikembalikan.").trim();
      y += 10;
      p.push(svgLine(A4_M, y, A4_R, y, 2));
      y += 28;
      for (const ln of wrapText(terms, 1020, 15, true, 3)) {
        p.push(svgText(550, y, 15, escapeXml(ln), { bold: true, anchor: "middle" }));
        y += 20;
      }
    }
  }

  const H = y + 30;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${A4_W}" height="${H}" viewBox="0 0 ${A4_W} ${H}"><rect width="100%" height="100%" fill="#FFFFFF"/>${p.join("")}</svg>`;
  return { svg, width: A4_W, height: H };
}

// ---------------------------------------------------------------------------
// Builder SVG — STRUK_KECIL (thermal 80mm, lebar 640px)
// ---------------------------------------------------------------------------

function buildStrukSvg(
  sale: BotInvoiceSale,
  store: BotInvoiceStore,
  logo?: BotInvoiceLogo | null
): { svg: string; width: number; height: number } {
  const W = 640;
  const M = 24;
  const R = W - M;
  const p: string[] = [];
  let y = 30;
  const cx = W / 2;

  const center = (text: string, size: number, bold = false, fill?: string, italic = false) => {
    p.push(svgText(cx, y, size, escapeXml(text), { bold, fill, italic, anchor: "middle" }));
  };
  const dash = () => {
    p.push(svgLine(M, y, R, y, 1.5, "7,5"));
    y += 26;
  };
  const row = (label: string, value: string, size = 19, boldValue = false, fill?: string) => {
    p.push(svgText(M, y, size, escapeXml(label)));
    p.push(svgText(R, y, size, escapeXml(value), { anchor: "end", bold: boldValue, fill }));
    y += 28;
  };

  if (store.showHeader) {
    // Logo toko di tengah, di atas nama toko (struk thermal: logo
    // kecil supaya tidak makan kertas; lebar maks 160px).
    if (logo) {
      const aspect = logo.width / logo.height;
      const w = Math.min(160, Math.round(72 * aspect));
      const h = Math.max(1, Math.round(w / aspect));
      p.push(
        `<image x="${cx - Math.round(w / 2)}" y="${y}" width="${w}" height="${h}" href="${logo.dataUri}" xlink:href="${logo.dataUri}" preserveAspectRatio="xMidYMid meet"/>`
      );
      // Jeda 28px: teks SVG digambar dari baseline, jadi huruf nama
      // naik ~20px di atas baseline — jeda 12px masih menyentuh logo.
      y += h + 28;
    }
    center(displayStoreName(store), 28, true);
    y += 34;
    if (store.tagline) {
      center(store.tagline, 17, false, "#374151", true);
      y += 24;
    }
    if (store.address) {
      for (const ln of wrapText(store.address, W - 2 * M, 17, false, 2)) {
        center(ln, 17, false, "#4B5563");
        y += 22;
      }
    }
    if (store.phone) {
      center("Telp: " + store.phone, 17, false, "#4B5563");
      y += 24;
    }
    y += 6;
    dash();
  }

  row("No. Invoice", "#" + sale.invoiceNumber, 19, true);
  row("Tanggal", formatDateWita(sale.saleDate));
  row("Kasir", sale.cashierName || "-");
  if (store.showCustomerInfo && sale.customer) {
    row("Pelanggan", sale.customer.name, 19, true);
  }
  dash();
  p.push(svgText(M, y, 19, "DAFTAR BARANG", { bold: true }));
  y += 30;

  for (const item of sale.items) {
    for (const ln of wrapText(item.name, W - 2 * M, 20, true, 2)) {
      p.push(svgText(M, y, 20, escapeXml(ln), { bold: true }));
      y += 26;
    }
    p.push(
      svgText(M, y, 18, escapeXml(`${item.quantity} ${item.unitName} x ${formatRupiah(item.unitPrice)}`), { fill: "#4B5563" })
    );
    p.push(svgText(R, y, 19, formatRupiah(item.subtotal), { bold: true, anchor: "end" }));
    y += 26;
    if (item.discount > 0) {
      p.push(svgText(R, y, 17, "Diskon Item: -" + formatRupiah(item.discount), { fill: "#DC2626", anchor: "end" }));
      y += 24;
    }
    y += 6;
  }
  dash();
  const totalQty = sale.items.reduce((s, it) => s + it.quantity, 0);
  row("Total Qty", totalQty + " Pcs", 19, true);
  row("Subtotal", formatRupiah(sale.totalAmount));
  if (sale.discount > 0) row("Diskon Global", "-" + formatRupiah(sale.discount), 19, false, "#DC2626");
  if (sale.tax > 0) row("Pajak", formatRupiah(sale.tax));
  dash();
  row("GRAND TOTAL", formatRupiah(sale.grandTotal), 23, true);
  dash();
  row("Metode Bayar", paymentLabel(sale.paymentMethod), 19, true);
  row("Bayar", formatRupiah(sale.paidAmount));
  row("Kembalian", formatRupiah(sale.changeAmount), 19, true, "#059669");

  if (store.showPaymentInfo && hasBankInfo(store)) {
    y += 4;
    dash();
    center("REKENING BANK:", 18, true);
    y += 26;
    center(`${store.bankName ?? ""} - ${store.bankAccount ?? ""}`, 18);
    y += 26;
    center("a/n " + (store.bankHolder ?? ""), 18, true);
    y += 26;
  }

  if (store.showFooter) {
    dash();
    center("TERIMA KASIH", 18, true);
    y += 26;
    const terms = (store.footerTerms || "Barang yang sudah dibeli tidak dapat ditukar atau dikembalikan.").trim();
    for (const ln of wrapText(terms, W - 2 * M, 15, false, 3)) {
      center(ln, 15, false, "#6B7280");
      y += 20;
    }
  }

  const H = y + 24;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="100%" height="100%" fill="#FFFFFF"/>${p.join("")}</svg>`;
  return { svg, width: W, height: H };
}

// ---------------------------------------------------------------------------
// API publik modul ini
// ---------------------------------------------------------------------------

export function buildInvoiceSvg(
  sale: BotInvoiceSale,
  store: BotInvoiceStore,
  logo?: BotInvoiceLogo | null
): { svg: string; width: number; height: number } {
  const layout = resolveLayout(store);
  if (layout === "STRUK_KECIL") return buildStrukSvg(sale, store, logo);
  return buildA4Svg(sale, store, layout, logo);
}

/**
 * Render invoice jadi PNG (Buffer). Font HARUS sudah dipastikan ada
 * oleh route (checkInvoiceFonts) sebelum memanggil ini — kalau font
 * hilang, sharp tetap mengembalikan PNG tapi teksnya kosong.
 */
export async function renderInvoicePng(
  sale: BotInvoiceSale,
  store: BotInvoiceStore,
  logo?: BotInvoiceLogo | null
): Promise<Buffer> {
  applyInvoiceFontConfig();
  const { svg } = buildInvoiceSvg(sale, store, logo);
  return sharp(Buffer.from(svg, "utf8")).png().toBuffer();
}

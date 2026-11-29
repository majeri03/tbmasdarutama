/**
 * WS-4 (29 Nov 2026) — invoice bot sebagai file PDF.
 *
 * OPSI KEDUA v2.9.2 (permintaan Jery 29 Nov 20:07 WITA: gambar yang
 * utama, PDF pilihan kedua). Endpoint-nya
 * GET /api/bot/invoices/[id]/pdf (lihat route.ts di sebelah).
 *
 * Cara kerja — jsPDF murni (tanpa browser, tanpa DOM):
 * jsPDF 4 + jspdf-autotable 5 SUDAH jadi dependensi repo (dipakai
 * client-side untuk download PDF) dan keduanya murni JavaScript,
 * jadi bisa jalan di route server Next.js. PDF digambar ulang dari
 * data Sale + StoreSetting yang sama dengan template web
 * (src/lib/invoicePdfGenerator.ts): kop toko, nomor, tanggal WITA,
 * pelanggan, tabel item, terbilang, rekening bank (kecuali surat
 * jalan), total, cara bayar, tanda tangan, syarat footer — mengikuti
 * store.invoiceLayoutType (INVOICE_BESAR / FAKTUR_NCR / SURAT_JALAN /
 * STRUK_KECIL).
 *
 * JUJUR SOAL BATASAN: ini gambar-ulang (redraw) dengan primitif
 * jsPDF, BUKAN render piksel-demi-piksel template HTML web — jalur
 * HTML -> PDF yang dipakai web hari ini (html2canvas) butuh DOM /
 * browser dan tidak ada server-side. Elemen, urutan, label, dan
 * NILAI-nya sama dengan template web; teks PDF tetap bisa dipilih
 * (selectable), bukan gambar. Logo toko (v2.9.2 logo-fix) disisipkan
 * dari StoreSetting.logoUrl bila ada dan "Tampilkan Logo" aktif —
 * diambil saat request oleh fetchStoreLogo; bila logo tidak bisa
 * diambil, kop tetap teks tebal seperti template FAKTUR_NCR.
 */
import { jsPDF } from "jspdf";
import { autoTable } from "jspdf-autotable";
import {
  BotInvoiceLayout,
  BotInvoiceSale,
  BotInvoiceStore,
  displayStoreName,
  formatDateWita,
  formatRupiah,
  getTerbilangRupiah,
  hasBankInfo,
  paymentLabel,
  resolveLayout,
  wrapText,
} from "./bot-invoice";
import type { BotInvoiceLogo } from "./bot-invoice-logo";

type Doc = jsPDF;

function lastTableY(doc: Doc, fallback: number): number {
  const t = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable;
  return t?.finalY ?? fallback;
}

/** Kalau sisa halaman < needed mm, pindah halaman baru. */
function ensureSpace(doc: Doc, y: number, needed: number, topMargin = 14): number {
  const pageH = doc.internal.pageSize.getHeight();
  if (y + needed > pageH - 14) {
    doc.addPage();
    return topMargin;
  }
  return y;
}

function drawA4Pdf(
  doc: Doc,
  sale: BotInvoiceSale,
  store: BotInvoiceStore,
  layout: BotInvoiceLayout,
  logo?: BotInvoiceLogo | null
): void {
  const isDo = layout === "SURAT_JALAN";
  const W = doc.internal.pageSize.getWidth(); // 210
  const M = 14;
  const R = W - M; // 196
  const CW = W - 2 * M; // 182
  let y = 16;

  const title = isDo ? "SURAT JALAN" : layout === "FAKTUR_NCR" ? "FAKTUR" : "INVOICE";
  const dateStr = formatDateWita(sale.saleDate);

  // ---- Kop ----
  if (store.showHeader) {
    const headerTop = y;
    // Logo toko (template web: tinggi 64px; di PDF 14mm, lebar ikut
    // rasio aspek, maks 42mm). addImage dibungkus try/catch — logo
    // yang rusak TIDAK BOLEH menggagalkan PDF; lanjut kop teks.
    const LOGO_H_MM = 14;
    let logoW = 0;
    let logoH = 0;
    if (logo) {
      const aspect = logo.width / logo.height;
      logoW = Math.min(42, LOGO_H_MM * aspect);
      logoH = logoW / aspect;
      try {
        doc.addImage(logo.dataUri, "PNG", M, y, logoW, logoH);
      } catch {
        logoW = 0;
        logoH = 0;
      }
    }
    const textX = M + (logoW > 0 ? logoW + 4 : 0);
    const addrW = Math.max(40, 110 - (logoW > 0 ? logoW + 4 : 0));
    doc.setFont("helvetica", "bold");
    doc.setFontSize(16);
    doc.text(displayStoreName(store), textX, y + 6);
    let leftY = y + 6;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    if (store.address) {
      for (const ln of wrapText(store.address, addrW, 10, false, 2)) {
        leftY += 5;
        doc.text(ln, textX, leftY);
      }
    }
    if (store.phone) {
      leftY += 5;
      doc.text("Telp: " + store.phone, textX, leftY);
    }
    doc.setFont("helvetica", "bold");
    doc.setFontSize(18);
    doc.text(title, R, y + 6, { align: "right" });
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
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
    let rightY = y + 6;
    for (const [label, value] of meta) {
      rightY += 5.5;
      doc.text(label + " : " + value, R, rightY, { align: "right" });
    }
    const headerBottom =
      Math.max(leftY, rightY, logoW > 0 ? headerTop + logoH : 0) + 4;
    if (layout === "INVOICE_BESAR") {
      doc.setLineWidth(0.5);
      doc.rect(M - 2, headerTop - 2, CW + 4, headerBottom - headerTop + 4);
    } else {
      doc.setLineWidth(0.7);
      doc.line(M, headerBottom, R, headerBottom);
    }
    y = headerBottom + 8;
  }

  // ---- Info pelanggan / tujuan pengiriman ----
  if (store.showCustomerInfo) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.text(isDo ? "TUJUAN PENGIRIMAN" : "CUSTOMER INFO", M, y);
    y += 6;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    const c = sale.customer;
    if (isDo) {
      doc.text("Nama Penerima : " + (c?.name ?? "Umum"), M, y);
      y += 5.5;
      const doAddr = wrapText(c?.address ?? "-", 170, 10, false, 2);
      doAddr.forEach((ln, li) => {
        doc.text((li === 0 ? "Alamat Kirim : " : "") + ln, M, y);
        y += 5.5;
      });
      if (c?.phone) {
        doc.text("No. Telepon : " + c.phone, M, y);
        y += 5.5;
      }
    } else {
      doc.text("Customer : " + (c?.name ?? "Umum"), M, y);
      y += 5.5;
      if (c?.phone) {
        doc.text("Phone : " + c.phone, M, y);
        y += 5.5;
      }
      if (c?.address) {
        const addrLines = wrapText(c.address, 170, 10, false, 2);
        addrLines.forEach((ln, li) => {
          doc.text((li === 0 ? "Address : " : "") + ln, M, y);
          y += 5.5;
        });
      }
    }
    y += 4;
  }

  // ---- Tabel item (autotable: pecah halaman otomatis + ulang header) ----
  if (isDo) {
    autoTable(doc, {
      startY: y,
      head: [["No", "Nama Barang / Deskripsi", "Kuantitas", "Keterangan"]],
      body: sale.items.map((item, i) => [
        String(i + 1),
        item.name + "\n" + item.code,
        `${item.quantity} ${item.unitName}`,
        "-",
      ]),
      theme: "grid",
      styles: { font: "helvetica", fontSize: 9, cellPadding: 1.8, overflow: "linebreak" },
      headStyles: { fillColor: [17, 24, 39], textColor: 255, fontStyle: "bold" },
      columnStyles: {
        0: { halign: "center", cellWidth: 12 },
        2: { halign: "center", cellWidth: 30 },
        3: { halign: "left", cellWidth: 30 },
      },
      margin: { left: M, right: M },
    });
  } else {
    autoTable(doc, {
      startY: y,
      head: [["No", "Description", "Qty", "Price", "Gross", "%", "Disc", "Net"]],
      body: sale.items.map((item, i) => {
        const gross = item.quantity * item.unitPrice;
        const pct = item.discount > 0 && gross > 0 ? Math.round((item.discount / gross) * 100) : 0;
        return [
          String(i + 1),
          item.name + "\n" + item.code,
          `${item.quantity} ${item.unitName}`,
          formatRupiah(item.unitPrice),
          formatRupiah(gross),
          pct + "%",
          item.discount > 0 ? formatRupiah(item.discount) : "Rp 0",
          formatRupiah(item.subtotal),
        ];
      }),
      theme: "grid",
      styles: { font: "helvetica", fontSize: 9, cellPadding: 1.8, overflow: "linebreak" },
      headStyles: { fillColor: [17, 24, 39], textColor: 255, fontStyle: "bold" },
      columnStyles: {
        0: { halign: "center", cellWidth: 10 },
        2: { halign: "center", cellWidth: 18 },
        3: { halign: "right", cellWidth: 24 },
        4: { halign: "right", cellWidth: 26 },
        5: { halign: "center", cellWidth: 10 },
        6: { halign: "right", cellWidth: 24 },
        7: { halign: "right", cellWidth: 26, fontStyle: "bold" },
      },
      margin: { left: M, right: M },
    });
  }
  y = lastTableY(doc, y + 40) + 8;

  if (isDo) {
    y = ensureSpace(doc, y, 40);
    doc.setFont("helvetica", "italic");
    doc.setFontSize(9);
    doc.setTextColor(75, 85, 99);
    doc.text(
      "* Harap periksa barang kiriman dengan seksama sebelum menandatangani surat jalan ini.",
      M, y
    );
    doc.setTextColor(0, 0, 0);
    y += 16;
    const centers = [M + 30, W / 2, R - 30];
    const sigs: Array<[string, string]> = [
      ["Diterima Oleh,", "( Pelanggan )"],
      ["Pengirim / Sopir,", "( Sopir )"],
      ["Hormat Kami,", "( " + (sale.cashierName || "Authorized") + " )"],
    ];
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    sigs.forEach(([label], idx) => {
      doc.text(label, centers[idx], y, { align: "center" });
    });
    y += 16;
    sigs.forEach(([, name], idx) => {
      doc.line(centers[idx] - 22, y, centers[idx] + 22, y);
      doc.setFont("helvetica", "bold");
      doc.text(name, centers[idx], y + 5, { align: "center" });
      doc.setFont("helvetica", "normal");
    });
    return;
  }

  // ---- Bawah: kiri terbilang + bank + tanda tangan; kanan total ----
  y = ensureSpace(doc, y, 60);
  const leftX = M;
  const rightX = 128;
  let leftY = y;
  let rightY = y;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  const tbLines = wrapText(getTerbilangRupiah(sale.grandTotal), 105, 10, false, 4);
  doc.setFont("helvetica", "bold");
  doc.text("Terbilang:", leftX, leftY);
  doc.setFont("helvetica", "italic");
  const tbLabelW = doc.getTextWidth("Terbilang: ") + 2;
  tbLines.forEach((ln, i) => {
    doc.text(ln, i === 0 ? leftX + tbLabelW : leftX, leftY);
    leftY += 5;
  });
  leftY += 3;

  if (store.showPaymentInfo && hasBankInfo(store)) {
    leftY += 3;
    doc.setFont("helvetica", "bold");
    doc.text("REKENING BANK:", leftX, leftY);
    leftY += 5.5;
    doc.setFont("helvetica", "normal");
    doc.text(store.bankName ?? "", leftX, leftY);
    leftY += 5.5;
    doc.text("A/C: " + (store.bankAccount ?? ""), leftX, leftY);
    leftY += 5.5;
    doc.text("A/N: " + (store.bankHolder ?? ""), leftX, leftY);
    leftY += 5.5;
  }

  const totals: Array<{ label: string; value: string; bold?: boolean; size?: number; red?: boolean; green?: boolean }> = [
    { label: "Gross Total", value: formatRupiah(sale.totalAmount) },
    { label: "Discount", value: "(" + formatRupiah(sale.discount) + ")", red: true },
    { label: "Tax", value: formatRupiah(sale.tax) },
  ];
  for (const t of totals) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.setTextColor(0, 0, 0);
    doc.text(t.label, rightX, rightY);
    doc.setFont("helvetica", "normal");
    if (t.red) doc.setTextColor(220, 38, 38);
    doc.text(t.value, R, rightY, { align: "right" });
    doc.setTextColor(0, 0, 0);
    rightY += 6;
  }
  doc.setLineWidth(0.5);
  doc.line(rightX, rightY - 1, R, rightY - 1);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.text("Grand Total", rightX, rightY + 5);
  doc.text(formatRupiah(sale.grandTotal), R, rightY + 5, { align: "right" });
  rightY += 11;
  doc.setFontSize(10);
  doc.text("Paid", rightX, rightY);
  doc.setFont("helvetica", "normal");
  doc.text(formatRupiah(sale.paidAmount), R, rightY, { align: "right" });
  rightY += 6;
  doc.setFont("helvetica", "bold");
  doc.text("Change", rightX, rightY);
  doc.setTextColor(5, 150, 105);
  doc.text(formatRupiah(sale.changeAmount), R, rightY, { align: "right" });
  doc.setTextColor(0, 0, 0);
  rightY += 6;

  const sigY = Math.max(leftY, rightY) + 12;
  y = ensureSpace(doc, sigY, 30);
  if (store.showSignature) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.text("Hormat Kami,", 108, y, { align: "center" });
    doc.setFont("helvetica", "bold");
    doc.text(sale.cashierName || "Authorized", 108, y + 14, { align: "center" });
    doc.line(88, y + 15.5, 128, y + 15.5);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(75, 85, 99);
    doc.text("Authorized Signature", 108, y + 20, { align: "center" });
    doc.setTextColor(0, 0, 0);
    y += 26;
  }

  if (store.showFooter) {
    const terms = (store.footerTerms || "Barang yang sudah dibeli tidak dapat ditukar atau dikembalikan.").trim();
    y = ensureSpace(doc, y, 16);
    doc.setLineWidth(0.7);
    doc.line(M, y, R, y);
    y += 6;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    for (const ln of wrapText(terms, 182, 8, true, 3)) {
      doc.text(ln, W / 2, y, { align: "center" });
      y += 4.5;
    }
  }
}

function drawStrukPdf(
  doc: Doc,
  sale: BotInvoiceSale,
  store: BotInvoiceStore,
  logo?: BotInvoiceLogo | null
): void {
  const W = 80;
  const M = 4;
  const R = W - M;
  const cx = W / 2;
  let y = 8;

  const center = (text: string, size: number, bold = false) => {
    doc.setFont("courier", bold ? "bold" : "normal");
    doc.setFontSize(size);
    doc.text(text, cx, y, { align: "center" });
  };
  const dash = () => {
    doc.setLineDashPattern([1, 1], 0);
    doc.line(M, y, R, y);
    doc.setLineDashPattern([], 0);
    y += 5;
  };
  const row = (label: string, value: string, size = 9, bold = false) => {
    doc.setFont("courier", bold ? "bold" : "normal");
    doc.setFontSize(size);
    doc.text(label, M, y);
    doc.text(value, R, y, { align: "right" });
    y += 4.5;
  };
  const pageIfNeeded = (need: number) => {
    if (y + need > 280) {
      doc.addPage();
      y = 8;
    }
  };

  if (store.showHeader) {
    // Logo toko di tengah, di atas nama toko (maks lebar 30mm).
    if (logo) {
      const aspect = logo.width / logo.height;
      const w = Math.min(30, 16 * aspect);
      const h = w / aspect;
      try {
        doc.addImage(logo.dataUri, "PNG", cx - w / 2, y, w, h);
        // Jeda 6mm: teks jsPDF digambar dari baseline, jadi huruf nama
        // naik ~4mm di atas baseline — jeda 3mm masih menyentuh logo.
        y += h + 6;
      } catch {
        // Lanjut tanpa logo.
      }
    }
    center(displayStoreName(store), 12, true);
    y += 6;
    if (store.tagline) {
      center(store.tagline, 8);
      y += 4;
    }
    if (store.address) {
      for (const ln of wrapText(store.address, 70, 8, false, 2)) {
        center(ln, 8);
        y += 4;
      }
    }
    if (store.phone) {
      center("Telp: " + store.phone, 8);
      y += 4;
    }
    y += 2;
    dash();
  }
  row("No. Invoice", "#" + sale.invoiceNumber, 9, true);
  row("Tanggal", formatDateWita(sale.saleDate));
  row("Kasir", sale.cashierName || "-");
  if (store.showCustomerInfo && sale.customer) row("Pelanggan", sale.customer.name, 9, true);
  dash();
  doc.setFont("courier", "bold");
  doc.setFontSize(9);
  doc.text("DAFTAR BARANG", M, y);
  y += 5;

  for (const item of sale.items) {
    pageIfNeeded(14);
    for (const ln of wrapText(item.name, 70, 9, true, 2)) {
      doc.setFont("courier", "bold");
      doc.setFontSize(9);
      doc.text(ln, M, y);
      y += 4.5;
    }
    doc.setFont("courier", "normal");
    doc.setFontSize(8);
    doc.text(`${item.quantity} ${item.unitName} x ${formatRupiah(item.unitPrice)}`, M, y);
    doc.setFont("courier", "bold");
    doc.setFontSize(9);
    doc.text(formatRupiah(item.subtotal), R, y, { align: "right" });
    y += 4.5;
    if (item.discount > 0) {
      doc.setFont("courier", "normal");
      doc.setFontSize(8);
      doc.text("Diskon Item: -" + formatRupiah(item.discount), R, y, { align: "right" });
      y += 4;
    }
    y += 1.5;
  }
  dash();
  const totalQty = sale.items.reduce((s, it) => s + it.quantity, 0);
  row("Total Qty", totalQty + " Pcs", 9, true);
  row("Subtotal", formatRupiah(sale.totalAmount));
  if (sale.discount > 0) row("Diskon Global", "-" + formatRupiah(sale.discount));
  if (sale.tax > 0) row("Pajak", formatRupiah(sale.tax));
  dash();
  row("GRAND TOTAL", formatRupiah(sale.grandTotal), 11, true);
  dash();
  row("Metode Bayar", paymentLabel(sale.paymentMethod), 9, true);
  row("Bayar", formatRupiah(sale.paidAmount));
  row("Kembalian", formatRupiah(sale.changeAmount), 9, true);

  if (store.showPaymentInfo && hasBankInfo(store)) {
    y += 2;
    dash();
    center("REKENING BANK:", 8, true);
    y += 4.5;
    center(`${store.bankName ?? ""} - ${store.bankAccount ?? ""}`, 8);
    y += 4.5;
    center("a/n " + (store.bankHolder ?? ""), 8, true);
    y += 4.5;
  }
  if (store.showFooter) {
    dash();
    center("TERIMA KASIH", 9, true);
    y += 5;
    const terms = (store.footerTerms || "Barang yang sudah dibeli tidak dapat ditukar atau dikembalikan.").trim();
    for (const ln of wrapText(terms, 70, 8, false, 3)) {
      center(ln, 8);
      y += 4;
    }
  }
}

/** Hasilkan PDF invoice sebagai Buffer. `logo` opsional (hasil
 *  fetchStoreLogo) — bila null, kop tetap teks seperti sebelumnya. */
export function generateBotInvoicePdf(
  sale: BotInvoiceSale,
  store: BotInvoiceStore,
  logo?: BotInvoiceLogo | null
): Buffer {
  const layout = resolveLayout(store);
  let doc: Doc;
  if (layout === "STRUK_KECIL") {
    doc = new jsPDF({ orientation: "portrait", unit: "mm", format: [80, 297] });
    drawStrukPdf(doc, sale, store, logo);
  } else {
    doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
    drawA4Pdf(doc, sale, store, layout, logo);
  }
  const out = doc.output("arraybuffer");
  return Buffer.from(out);
}

import prisma from '@/lib/prisma';
import { formatRupiah } from '@/lib/pure/format-id';

const PAYMENT_LABEL: Record<string, string> = {
  CASH: 'Tunai',
  TRANSFER: 'Transfer',
  CREDIT: 'Piutang',
  DEBIT_CARD: 'Kartu Debit',
  QRIS: 'QRIS',
};

// XSS fix (Nov 2026): teks dari database (nama pelanggan/produk/toko)
// tidak boleh ditempel mentah ke HTML invoice — karakter < > & " '
 // diubah jadi kode aman supaya tidak bisa menjalankan script.
const escapeHtml = (s: unknown): string =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"} as Record<string, string>)[c]);

export const getStoreSettings = async () => {
  try {
    const store = await prisma.storeSetting.findFirst();
    if (store) return store;
  } catch (e) {
    console.warn('[INVOICE_PDF] Error getting store settings:', e);
  }
  // TIDAK ADA data toko di DB (atau DB tidak bisa dibaca): kembalikan string
  // kosong, JANGAN data toko rekaan. Template menampilkan "Data toko belum
  // diisi" sebagai ganti nama toko dan menyembunyikan blok bank.
  return {
    name: '',
    phone: '',
    address: '',
    tagline: '',
    logoUrl: null,
    bankName: '',
    bankAccount: '',
    bankHolder: '',
  };
};

// Helper terbilang rupiah
export const numberToTerbilang = (num: number): string => {
  const units = ['', 'Satu', 'Dua', 'Tiga', 'Empat', 'Lima', 'Enam', 'Tujuh', 'Delapan', 'Sembilan', 'Sepuluh', 'Sebelas'];
  if (num < 12) return units[num];
  if (num < 20) return numberToTerbilang(num - 10) + ' Belas';
  if (num < 100) return numberToTerbilang(Math.floor(num / 10)) + ' Puluh ' + numberToTerbilang(num % 10);
  if (num < 200) return 'Seratus ' + numberToTerbilang(num - 100);
  if (num < 1000) return numberToTerbilang(Math.floor(num / 100)) + ' Ratus ' + numberToTerbilang(num % 100);
  if (num < 2000) return 'Seribu ' + numberToTerbilang(num - 1000);
  if (num < 1000000) return numberToTerbilang(Math.floor(num / 1000)) + ' Ribu ' + numberToTerbilang(num % 1000);
  if (num < 1000000000) return numberToTerbilang(Math.floor(num / 1000000)) + ' Juta ' + numberToTerbilang(num % 1000000);
  return num.toString();
};

export const getTerbilangRupiah = (num: number): string => {
  try {
    const raw = numberToTerbilang(Math.floor(num));
    if (!raw) return 'Nol Rupiah';
    return (raw + ' Rupiah').replace(/\s+/g, ' ').trim();
  } catch {
    return '-';
  }
};

// Bentuk data penjualan terserialisasi (Decimal sudah jadi number) dari
// getSaleById, pengaturan toko, dan override layout dari pemanggil.
interface InvoiceSaleItem {
  quantity: number;
  unitPrice: number;
  discount: number;
  subtotal: number;
  product: { name: string; code?: string };
  unit?: { name: string; symbol?: string | null } | null;
}

interface InvoiceSaleData {
  invoiceNumber: string;
  createdAt?: Date | string;
  saleDate: Date | string;
  paymentMethod: string;
  totalAmount: number;
  discount: number;
  tax: number;
  grandTotal: number;
  paidAmount: number;
  changeAmount: number;
  customer?: {
    name: string;
    phone?: string | null;
    address?: string | null;
  } | null;
  cashier?: { name: string } | null;
  saleItems?: InvoiceSaleItem[];
}

interface InvoiceStoreData {
  name?: string | null;
  phone?: string | null;
  address?: string | null;
  tagline?: string | null;
  logoUrl?: string | null;
  bankName?: string | null;
  bankAccount?: string | null;
  bankHolder?: string | null;
  invoiceLayoutType?: string | null;
  invoiceShowHeader?: boolean | null;
  invoiceShowCustomerInfo?: boolean | null;
  invoiceShowPaymentInfo?: boolean | null;
  invoiceShowSignature?: boolean | null;
  invoiceShowFooter?: boolean | null;
  invoiceShowLogo?: boolean | null;
  invoiceFooterTerms?: string | null;
}

interface InvoiceCustomLayout {
  layoutType?: string;
  fontSizeScale?: number;
  showHeader?: boolean;
  showCustomerInfo?: boolean;
  showPaymentInfo?: boolean;
  showSignature?: boolean;
  showFooter?: boolean;
  showLogo?: boolean;
  bankName?: string;
  bankAccount?: string;
  bankHolder?: string;
  footerTerms?: string;
}

export const generateInvoiceHtml = (
  sale: InvoiceSaleData,
  store: InvoiceStoreData,
  customLayout?: InvoiceCustomLayout
) => {
  const layout = {
    layoutType: store?.invoiceLayoutType || 'INVOICE_BESAR',
    fontSizeScale: 1.0,
    showHeader: store?.invoiceShowHeader ?? true,
    showCustomerInfo: store?.invoiceShowCustomerInfo ?? true,
    showPaymentInfo: store?.invoiceShowPaymentInfo ?? true,
    showSignature: store?.invoiceShowSignature ?? true,
    showFooter: store?.invoiceShowFooter ?? true,
    showLogo: store?.invoiceShowLogo ?? true,
    bankName: store?.bankName || '',
    bankAccount: store?.bankAccount || '',
    bankHolder: store?.bankHolder || '',
    footerTerms: store?.invoiceFooterTerms || 'Barang yang sudah dibeli tidak dapat ditukar atau dikembalikan.',
    ...(customLayout || {})
  };

  const scale = layout.fontSizeScale || 1.0;
  // Nama toko dari DB; kalau kosong tampilkan catatan jelas, bukan nama rekaan.
  const displayStoreName = (store?.name || '').trim() || 'Data toko belum diisi';
  // Blok bank tampil kapan pun toko sudah menyimpan data bank (metode bayar
  // apa pun) — bukan hanya TRANSFER. Surat jalan tidak pernah memakai ini
  // (template SURAT_JALAN di bawah tidak punya blok bank sama sekali).
  const hasBankInfo = Boolean((layout.bankAccount || '').trim());
  const baseUrl = process.env.NEXT_PUBLIC_API_URL || '';
  const logoUrl = store.logoUrl
    ? (store.logoUrl.startsWith('http') ? store.logoUrl : `${baseUrl}${store.logoUrl}`)
    : null;

  const dateStr = new Date(sale.createdAt || sale.saleDate).toLocaleDateString('id-ID', {
    timeZone: 'Asia/Makassar',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });

  const fullDateStr = new Date(sale.createdAt || sale.saleDate).toLocaleDateString('id-ID', {
    timeZone: 'Asia/Makassar',
    weekday: 'long',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  // Watermark PAID/UNPAID (item 211) DIHAPUS TOTAL — perbaikan ke-4
  // (27 Nov 2026, atas permintaan user): tidak ada lagi watermark di
  // layar, cetak, maupun download PDF, di semua layout.

  const items = sale.saleItems || [];

  if (layout.layoutType === 'STRUK_KECIL') {
    // 1. TEMPLATE STRUK KECIL (THERMAL 58mm/80mm)
    // Baris item sebagai TABEL 2 kolom (bukan flex): di WebView HP, flex +
    // font monospace yang lebarnya beda membuat "1 Zak x Rp 78.000" patah
    // aneh; sel kanan nowrap menjamin subtotal tidak pernah terbelah.
    const itemsHtml = items.map((item) => `
      <div style="margin-bottom: 6px; font-size: ${12 * scale}px;">
        <div style="font-weight: bold;">${escapeHtml(item.product.name)}</div>
        <table style="width: 100%; border-collapse: separate; border-spacing: 0; line-height: 1.3;">
          <tr>
            <td style="padding: 0; font-size: ${11 * scale}px; color: #4B5563;">${item.quantity} ${escapeHtml(item.unit?.name || 'Unit')} x ${formatRupiah(item.unitPrice)}</td>
            <td style="padding: 0; width: 1%; text-align: right; font-size: ${11 * scale}px; font-weight: bold; color: #111827; white-space: nowrap;">${formatRupiah(item.subtotal)}</td>
          </tr>
        </table>
        ${item.discount > 0 ? `
          <div style="font-size: ${10 * scale}px; color: #DC2626; text-align: right;">
            Diskon Item: -${formatRupiah(item.discount)}
          </div>
        ` : ''}
      </div>
    `).join('');

    return `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <meta name="color-scheme" content="light">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Struk POS</title>
        <style>
          /* WS-5 (27 Nov 2026): faktur WAJIB terang walau HP mode gelap. */
          html { background: #ffffff; color-scheme: light; }
          body {
            font-family: 'Courier New', Courier, monospace;
            color: #111827;
            margin: 0;
            padding: 10px;
            background: #ffffff;
            line-height: 1.3;
          }
          .container {
            max-width: 300px;
            margin: 0 auto;
            position: relative;
            overflow: hidden;
          }
          .divider {
            border-top: 1px dashed #000000;
            margin: 6px 0;
          }
          .double-divider {
            border-top: 2px dashed #000000;
            margin: 6px 0;
          }
          .row {
            display: flex;
            justify-content: space-between;
            font-size: ${11 * scale}px;
            margin: 3px 0;
          }
          .row div:last-child {
            white-space: nowrap;
          }
          .bold {
            font-weight: bold;
          }
          .center {
            text-align: center;
          }
        </style>
      </head>
      <body>
        <div class="container">
          ${layout.showHeader ? `
            <div class="center">
              <div style="font-size: ${16 * scale}px; font-weight: bold;">${escapeHtml(displayStoreName)}</div>
              ${store.tagline ? `<div style="font-size: ${10 * scale}px; font-style: italic;">${escapeHtml(store.tagline)}</div>` : ''}
              <div style="font-size: ${10 * scale}px; color: #4B5563; margin-top: 4px;">
                ${store.address ? `${escapeHtml(store.address)}<br>` : ''}
                ${store.phone ? `Telp: ${escapeHtml(store.phone)}` : ''}
              </div>
            </div>
            <div class="divider"></div>
          ` : ''}

          <div style="font-size: ${11 * scale}px; color: #374151;">
            <div class="row"><div>No. Invoice</div><div class="bold">#${sale.invoiceNumber}</div></div>
            <div class="row"><div>Tanggal</div><div>${dateStr}</div></div>
            <div class="row"><div>Kasir</div><div>${escapeHtml(sale.cashier?.name || '-')}</div></div>
            ${layout.showCustomerInfo && sale.customer ? `
              <div class="row"><div>Pelanggan</div><div class="bold">${escapeHtml(sale.customer.name)}</div></div>
            ` : ''}
          </div>

          <div class="double-divider"></div>
          
          <div style="font-size: ${11 * scale}px; font-weight: bold; margin-bottom: 8px; text-transform: uppercase;">Daftar Barang</div>
          <div>${itemsHtml}</div>
          
          <div class="double-divider"></div>

          <div style="font-size: ${12 * scale}px;">
            <div class="row"><div>Total Qty</div><div class="bold">${items.reduce((sum: number, item) => sum + item.quantity, 0)} Pcs</div></div>
            <div class="row"><div>Subtotal</div><div>${formatRupiah(sale.totalAmount)}</div></div>
            ${sale.discount > 0 ? `<div class="row" style="color: #DC2626;"><div>Diskon Global</div><div>-${formatRupiah(sale.discount)}</div></div>` : ''}
            ${sale.tax > 0 ? `<div class="row"><div>Pajak</div><div>${formatRupiah(sale.tax)}</div></div>` : ''}
            <div class="divider"></div>
            <div class="row bold" style="font-size: ${14 * scale}px;">
              <div>GRAND TOTAL</div>
              <div>${formatRupiah(sale.grandTotal)}</div>
            </div>
            <div class="divider"></div>
            <div class="row"><div>Metode Bayar</div><div class="bold">${escapeHtml(PAYMENT_LABEL[sale.paymentMethod] || sale.paymentMethod)}</div></div>
            <div class="row"><div>Bayar</div><div>${formatRupiah(sale.paidAmount)}</div></div>
            <div class="row" style="color: #059669; font-weight: bold;"><div>Kembalian</div><div>${formatRupiah(sale.changeAmount)}</div></div>
          </div>

          ${layout.showPaymentInfo && hasBankInfo ? `
            <div class="divider"></div>
            <div style="font-size: ${10 * scale}px; background: #F3F4F6; padding: 6px; border-radius: 4px; text-align: center;">
              <div style="font-weight: bold;">REKENING BANK:</div>
              <div>${escapeHtml(layout.bankName)} - ${escapeHtml(layout.bankAccount)}</div>
              <div style="font-weight: bold;">a/n ${escapeHtml(layout.bankHolder)}</div>
            </div>
          ` : ''}

          ${layout.showFooter ? `
            <div class="divider"></div>
            <div class="center" style="font-size: ${9 * scale}px; color: #6B7280;">
              <div style="font-weight: bold; margin-bottom: 4px;">TERIMA KASIH</div>
              <div>${escapeHtml(layout.footerTerms)}</div>
            </div>
          ` : ''}
        </div>
      </body>
      </html>
    `;
  } else if (layout.layoutType === 'SURAT_JALAN') {
    // 2. TEMPLATE SURAT JALAN (DO - NO PRICE DETAILS)
    const itemsHtml = items.map((item, index) => `
      <tr style="font-size: ${11 * scale}px;">
        <td style="padding: 6px 8px; border: none; border-right: 1px solid #000000; border-bottom: 1px solid #000000; text-align: center;">${index + 1}</td>
        <td style="padding: 6px 8px; border: none; border-right: 1px solid #000000; border-bottom: 1px solid #000000;">
          <div style="font-weight: bold;">${escapeHtml(item.product.name)}</div>
          <div style="font-size: 10px; color: #4B5563;">${escapeHtml(item.product.code)}</div>
        </td>
        <td style="padding: 6px 8px; border: none; border-right: 1px solid #000000; border-bottom: 1px solid #000000; text-align: center; font-weight: bold; white-space: nowrap;">
          ${item.quantity} ${escapeHtml(item.unit?.name || 'Unit')}
        </td>
        <td style="padding: 6px 8px; border: none; border-right: 1px solid #000000; border-bottom: 1px solid #000000; font-style: italic; color: #4B5563;">
          -
        </td>
      </tr>
    `).join('');

    return `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <meta name="color-scheme" content="light">
        <title>Surat Jalan ${sale.invoiceNumber}</title>
        <style>
          /* WS-5 (27 Nov 2026): faktur WAJIB terang walau HP mode gelap. */
          html { background: #ffffff; color-scheme: light; }
          body {
            font-family: Arial, sans-serif;
            color: #000000;
            margin: 0;
            padding: 20px;
            background: #ffffff;
            font-size: ${11 * scale}px;
            line-height: 1.35;
          }
          .container {
            max-width: 800px;
            margin: 0 auto;
            position: relative;
            overflow: hidden;
          }
          .header-box {
            display: flex;
            justify-content: space-between;
            border: 2px solid #000000;
            padding: 10px;
            margin-bottom: 12px;
          }
          .header-box td {
            white-space: nowrap;
          }
          .store-title {
            font-size: ${16 * scale}px;
            font-weight: bold;
            margin-bottom: 5px;
          }
          .do-title {
            font-size: ${20 * scale}px;
            font-weight: bold;
            text-align: right;
            letter-spacing: 1px;
          }
          .info-table {
            width: 100%;
            border-collapse: collapse;
            margin-bottom: 20px;
          }
          .info-table td {
            padding: 4px;
            vertical-align: top;
          }
          .info-card {
            border: 1px solid #000000;
            padding: 8px;
            margin-bottom: 12px;
          }
          .info-card-title {
            font-weight: bold;
            text-transform: uppercase;
            padding-bottom: 4px;
            margin-bottom: 2px;
            font-size: ${11 * scale}px;
          }
          .product-table {
            width: 100%;
            /* Perbaikan ke-4 (html2canvas): separate, bukan collapse —
               garis collapse salah letak di HP (menembus judul/kolom). */
            border-collapse: separate;
            border-spacing: 0;
            border-top: 1px solid #000000;
            border-left: 1px solid #000000;
            margin-bottom: 16px;
            table-layout: fixed;
          }
          .product-table th {
            border: none;
            border-right: 1px solid #000000;
            border-bottom: 1px solid #000000;
            padding: 6px 8px;
            background: #E5E7EB;
            font-weight: bold;
            text-transform: uppercase;
            font-size: ${11 * scale}px;
            white-space: nowrap;
          }
          .signature-section {
            display: flex;
            justify-content: space-between;
            margin-top: 24px;
          }
          .signature-box {
            width: 28%;
            text-align: center;
          }
          .signature-line {
            border-top: 1px solid #000000;
            margin-top: 50px;
            font-weight: bold;
          }
        </style>
      </head>
      <body>
        <div class="container">
          <div class="header-box">
            <div>
              <div class="store-title">${escapeHtml(displayStoreName)}</div>
              <div style="font-size: 11px;">
                ${store.address ? `${escapeHtml(store.address)}<br>` : ''}
                ${store.phone ? `No. Telp: ${escapeHtml(store.phone)}` : ''}
              </div>
            </div>
            <div style="flex-shrink: 0;">
              <div class="do-title">SURAT JALAN</div>
              <table style="font-size: 11px; margin-top: 5px;">
                <tr><td>No. Dokumen</td><td>: <b>DO-${sale.invoiceNumber}</b></td></tr>
                <tr><td>No. Ref POS</td><td>: #${sale.invoiceNumber}</td></tr>
                <tr><td>Tanggal</td><td>: ${dateStr}</td></tr>
              </table>
            </div>
          </div>

          <div class="info-card">
            <div class="info-card-title">Tujuan Pengiriman</div>
            <div style="border-top: 1px solid #000000; margin-bottom: 6px;"></div>
            <table style="width: 100%;">
              <tr>
                <td style="width: 15%; font-weight: bold;">Nama Penerima</td>
                <td style="width: 85%;">: ${escapeHtml(sale.customer?.name || 'Umum')}</td>
              </tr>
              <tr>
                <td style="font-weight: bold; vertical-align: top;">Alamat Kirim</td>
                <td>: ${escapeHtml(sale.customer?.address || '-')}</td>
              </tr>
              ${sale.customer?.phone ? `
                <tr>
                  <td style="font-weight: bold;">No. Telepon</td>
                  <td>: ${escapeHtml(sale.customer.phone)}</td>
                </tr>
              ` : ''}
            </table>
          </div>

          <table class="product-table">
            <thead>
              <tr>
                <th style="width: 8%; text-align: center;">No</th>
                <th style="width: 52%; text-align: left;">Nama Barang / Deskripsi</th>
                <th style="width: 20%; text-align: center;">Kuantitas</th>
                <th style="width: 20%; text-align: left;">Keterangan</th>
              </tr>
            </thead>
            <tbody>
              ${itemsHtml}
            </tbody>
          </table>

          <div style="font-size: 11px; font-style: italic; color: #4B5563; margin-top: -10px;">
            * Harap periksa barang kiriman dengan seksama sebelum menandatangani surat jalan ini.
          </div>

          <div class="signature-section">
            <div class="signature-box">
              <div>Diterima Oleh,</div>
              <div class="signature-line">( Pelanggan )</div>
            </div>
            <div class="signature-box">
              <div>Pengirim / Sopir,</div>
              <div class="signature-line">( Sopir )</div>
            </div>
            <div class="signature-box">
              <div>Hormat Kami,</div>
              <div class="signature-line">( ${escapeHtml(sale.cashier?.name || 'Authorized')} )</div>
            </div>
          </div>
        </div>
      </body>
      </html>
    `;
  } else if (layout.layoutType === 'FAKTUR_NCR') {
    // 3. FAKTUR NCR (SIMILAR TO A4 BUT NO LOGO, NO GRIDS) — item 208: tanpa garis kotak/tabel, hanya garis bawah header tabel + garis total; baris dirapatkan.
    const itemsHtml = items.map((item, index) => {
      const gross = item.quantity * item.unitPrice;
      const discountPercent = item.discount > 0 ? Math.round((item.discount / gross) * 100) : 0;
      return `
        <tr style="font-size: ${11 * scale}px;">
          <td style="padding: 2px 6px; text-align: center; white-space: nowrap;">${index + 1}</td>
          <td style="padding: 2px 6px;">
            <div style="font-weight: bold; color: #000000;">${escapeHtml(item.product.name)}</div>
            <div style="font-size: 10px; color: #4B5563; font-family: monospace;">${escapeHtml(item.product.code)}</div>
          </td>
          <td style="padding: 2px 6px; text-align: center; white-space: nowrap;">
            ${item.quantity} ${escapeHtml(item.unit?.name || 'Unit')}
          </td>
          <td style="padding: 2px 6px; text-align: right; white-space: nowrap;">
            ${formatRupiah(item.unitPrice)}
          </td>
          <td style="padding: 2px 6px; text-align: right; white-space: nowrap;">
            ${formatRupiah(gross)}
          </td>
          <td style="padding: 2px 6px; text-align: center; white-space: nowrap;">
            ${discountPercent}%
          </td>
          <td style="padding: 2px 6px; text-align: right; color: #DC2626; white-space: nowrap;">
            ${item.discount > 0 ? `${formatRupiah(item.discount)}` : 'Rp 0'}
          </td>
          <td style="padding: 2px 6px; text-align: right; font-weight: bold; white-space: nowrap;">
            ${formatRupiah(item.subtotal)}
          </td>
        </tr>
      `;
    }).join('') || '';

    const terbilangStr = getTerbilangRupiah(sale.grandTotal);

    return `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <meta name="color-scheme" content="light">
        <title>Faktur NCR ${sale.invoiceNumber}</title>
        <style>
          /* WS-5 (27 Nov 2026): faktur WAJIB terang walau HP mode gelap. */
          html { background: #ffffff; color-scheme: light; }
          body {
            font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif;
            color: #000000;
            margin: 0;
            padding: 16px;
            font-size: ${11 * scale}px;
            line-height: 1.35;
          }
          .container {
            max-width: 850px;
            margin: 0 auto;
            background: #ffffff;
            position: relative;
            overflow: hidden;
          }
          .header-box {
            display: flex;
            justify-content: space-between;
            border-bottom: 2px solid #000000;
            padding-bottom: 10px;
            margin-bottom: 12px;
          }
          .store-info {
            flex: 1.5;
          }
          .store-name {
            font-size: ${16 * scale}px;
            font-weight: bold;
            color: #000000;
            margin: 0 0 4px 0;
            letter-spacing: 0.5px;
            text-transform: uppercase;
          }
          .invoice-title-col {
            flex: 1;
            text-align: right;
          }
          .invoice-title {
            font-size: ${20 * scale}px;
            font-weight: bold;
            color: #000000;
            margin: 0 0 10px 0;
            letter-spacing: 1px;
          }
          .meta-table {
            float: right;
            border-collapse: collapse;
            font-size: ${11 * scale}px;
          }
          .meta-table td {
            padding: 2px 4px;
            white-space: nowrap;
          }
          .meta-label {
            font-weight: bold;
            color: #000000;
          }
          .card-box {
            padding: 0;
            margin-bottom: 8px;
          }
          .card-box-title {
            font-weight: bold;
            text-transform: uppercase;
            padding-bottom: 4px;
            margin-bottom: 8px;
            font-size: ${11 * scale}px;
          }
          .data-table {
            width: 100%;
            /* Perbaikan ke-4 (html2canvas): separate, bukan collapse —
               garis collapse salah letak di HP (menembus teks header). */
            border-collapse: separate;
            border-spacing: 0;
            margin-bottom: 12px;
            table-layout: fixed;
          }
          .data-table th {
            border-bottom: 1.5px solid #000000;
            padding: 3px 6px;
            background: transparent;
            font-weight: bold;
            text-transform: uppercase;
            font-size: ${11 * scale}px;
            white-space: nowrap;
          }
          .bottom-container {
            display: flex;
            justify-content: space-between;
            margin-top: 10px;
            gap: 20px;
          }
          .bottom-left {
            flex: 1.4;
            display: flex;
            flex-direction: column;
            justify-content: space-between;
          }
          .terbilang-box {
            padding: 0;
            font-size: ${11 * scale}px;
            margin-bottom: 8px;
            background: transparent;
          }
          .transfer-box {
            padding: 0;
            font-size: ${11 * scale}px;
            background: transparent;
          }
          .signature-box {
            text-align: center;
            margin-top: auto;
            align-self: flex-end;
            padding-right: 30px;
            font-size: ${11 * scale}px;
          }
          .signature-line {
            width: 120px;
            border-top: 1px solid #000000;
            margin-top: 45px;
            font-weight: bold;
          }
          .bottom-right {
            flex: 1;
          }
          .totals-table {
            width: 100%;
            border-collapse: separate;
            border-spacing: 0;
            border: none;
          }
          .totals-table td {
            padding: 4px 6px;
            border: none;
          }
          .totals-label {
            font-weight: bold;
          }
          .grand-total-row {
            font-weight: bold;
            font-size: ${13 * scale}px;
          }
          .grand-total-row td {
            border-top: 1px solid #000000;
          }
          .footer-terms {
            text-align: center;
            margin-top: 14px;
            border-top: 2px solid #000000;
            padding-top: 8px;
            font-size: ${9 * scale}px;
            font-weight: bold;
            letter-spacing: 0.5px;
          }
        </style>
      </head>
      <body>
        <div class="container">
          <!-- ─── HEADER ─── -->
          ${layout.showHeader ? `
          <div class="header-box" style="align-items: center;">
            <div class="store-info">
              <div class="store-name" style="margin: 0; font-size: ${18 * scale}px; font-weight: bold; text-transform: uppercase;">${escapeHtml(displayStoreName)}</div>
              <div style="font-size: 11px; margin-top: 4px;">
                ${store.address ? `${escapeHtml(store.address)}<br>` : ''}
                ${store.phone ? `Phone: ${escapeHtml(store.phone)}` : ''}
              </div>
            </div>
            <div class="invoice-title-col">
              <div class="invoice-title">FAKTUR</div>
              <table class="meta-table">
                <tr>
                  <td class="meta-label">Number</td>
                  <td>: ${sale.invoiceNumber}</td>
                </tr>
                <tr>
                  <td class="meta-label">Date</td>
                  <td>: ${dateStr}</td>
                </tr>
                <tr>
                  <td class="meta-label">Payment</td>
                  <td>: ${escapeHtml(PAYMENT_LABEL[sale.paymentMethod] || sale.paymentMethod)}</td>
                </tr>
                <tr>
                  <td class="meta-label">Cashier</td>
                  <td>: ${escapeHtml(sale.cashier?.name || '-')}</td>
                </tr>
              </table>
            </div>
          </div>
          ` : ''}

          <!-- ─── CUSTOMER INFO ─── -->
          ${layout.showCustomerInfo ? `
            <div class="card-box">
              <div class="card-box-title">Customer Info</div>
              <table style="width: 100%; border-collapse: collapse;">
                <tr>
                  <td style="width: 12%; font-weight: bold;">Customer</td>
                  <td>: <b>${escapeHtml(sale.customer?.name || 'Umum')}</b></td>
                </tr>
                ${sale.customer?.phone ? `<tr><td style="font-weight: bold;">Phone</td><td>: ${escapeHtml(sale.customer.phone)}</td></tr>` : ''}
                ${sale.customer?.address ? `<tr><td style="font-weight: bold;">Address</td><td>: ${escapeHtml(sale.customer.address)}</td></tr>` : ''}
              </table>
            </div>
          ` : ''}

          <!-- ─── PRODUCTS TABLE ─── -->
          <table class="data-table">
            <thead>
              <tr>
                <th style="width: 5%; text-align: center;">No</th>
                <th style="width: 30%; text-align: left;">Description</th>
                <th style="width: 10%; text-align: center;">Qty</th>
                <th style="width: 12%; text-align: right;">Price</th>
                <th style="width: 12%; text-align: right;">Gross</th>
                <th style="width: 5%; text-align: center;">%</th>
                <th style="width: 12%; text-align: right;">Disc</th>
                <th style="width: 14%; text-align: right;">Net</th>
              </tr>
            </thead>
            <tbody>
              ${itemsHtml}
            </tbody>
          </table>

          <!-- ─── BOTTOM BLOCK ─── -->
          <div class="bottom-container">
            <div class="bottom-left">
              <div>
                <div class="terbilang-box">
                  <b>Terbilang:</b> <i>${terbilangStr}</i>
                </div>

                ${layout.showPaymentInfo && hasBankInfo ? `
                  <div class="transfer-box">
                    <b>REKENING BANK:</b><br>
                    ${escapeHtml(layout.bankName)}<br>
                    A/C: <b>${escapeHtml(layout.bankAccount)}</b><br>
                    A/N: <b>${escapeHtml(layout.bankHolder)}</b>
                  </div>
                ` : ''}
              </div>

              ${layout.showSignature ? `
                <div class="signature-box">
                  <div style="font-weight: bold; text-decoration: underline;">${escapeHtml(sale.cashier?.name || 'Authorized')}</div>
                  <div style="font-size: 9px; color: #4B5563; margin-top: 2px;">Authorized Signature</div>
                </div>
              ` : ''}
            </div>

            <div class="bottom-right">
              <table class="totals-table">
                <tr>
                  <td class="totals-label">Gross Total</td>
                  <td style="text-align: right; font-weight: bold;">${formatRupiah(sale.totalAmount)}</td>
                </tr>
                <tr>
                  <td class="totals-label">Discount</td>
                  <td style="text-align: right; color: #DC2626;">(${formatRupiah(sale.discount)})</td>
                </tr>
                <tr>
                  <td class="totals-label">Tax</td>
                  <td style="text-align: right;">${formatRupiah(sale.tax)}</td>
                </tr>
                <tr class="grand-total-row">
                  <td>Grand Total</td>
                  <td style="text-align: right; font-weight: bold;">${formatRupiah(sale.grandTotal)}</td>
                </tr>
                <tr>
                  <td class="totals-label">Paid</td>
                  <td style="text-align: right;">${formatRupiah(sale.paidAmount)}</td>
                </tr>
                <tr>
                  <td class="totals-label">Change</td>
                  <td style="text-align: right; font-weight: bold; color: #059669;">${formatRupiah(sale.changeAmount)}</td>
                </tr>
              </table>
            </div>
          </div>

          <!-- ─── TERMS / FOOTER ─── -->
          ${layout.showFooter ? `
            <div class="footer-terms">
              ${escapeHtml(layout.footerTerms)}
            </div>
          ` : ''}
        </div>
      </body>
      </html>
    `;
  } else {
    // 4. TEMPLATE INVOICE BESAR (A4 STYLE - EXACTLY LIKE INVOICE PICTURE!)
    const itemsHtml = items.map((item, index) => {
      const gross = item.quantity * item.unitPrice;
      const discountPercent = item.discount > 0 ? Math.round((item.discount / gross) * 100) : 0;
      return `
        <tr style="font-size: ${11 * scale}px;">
          <td style="padding: 4px 6px; text-align: center; white-space: nowrap;">${index + 1}</td>
          <td style="padding: 4px 6px;">
            <div style="font-weight: bold; color: #000000;">${escapeHtml(item.product.name)}</div>
            <div style="font-size: 10px; color: #4B5563; font-family: monospace;">${escapeHtml(item.product.code)}</div>
          </td>
          <td style="padding: 4px 6px; text-align: center; white-space: nowrap;">
            ${item.quantity} ${escapeHtml(item.unit?.name || 'Unit')}
          </td>
          <td style="padding: 4px 6px; text-align: right; white-space: nowrap;">
            ${formatRupiah(item.unitPrice)}
          </td>
          <td style="padding: 4px 6px; text-align: right; white-space: nowrap;">
            ${formatRupiah(gross)}
          </td>
          <td style="padding: 4px 6px; text-align: center; white-space: nowrap;">
            ${discountPercent}%
          </td>
          <td style="padding: 4px 6px; text-align: right; color: #DC2626; white-space: nowrap;">
            ${item.discount > 0 ? `${formatRupiah(item.discount)}` : 'Rp 0'}
          </td>
          <td style="padding: 4px 6px; text-align: right; font-weight: bold; white-space: nowrap;">
            ${formatRupiah(item.subtotal)}
          </td>
        </tr>
      `;
    }).join('') || '';

    const terbilangStr = getTerbilangRupiah(sale.grandTotal);

    return `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <meta name="color-scheme" content="light">
        <title>Invoice A4 ${sale.invoiceNumber}</title>
        <style>
          /* WS-5 (27 Nov 2026): faktur WAJIB terang walau HP mode gelap. */
          html { background: #ffffff; color-scheme: light; }
          body {
            font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif;
            color: #000000;
            margin: 0;
            padding: 16px;
            font-size: ${11 * scale}px;
            line-height: 1.35;
          }
          .container {
            max-width: 850px;
            margin: 0 auto;
            background: #ffffff;
            position: relative;
            overflow: hidden;
          }
          .header-box {
            display: flex;
            justify-content: space-between;
            border: 2px solid #000000;
            padding: 15px;
            margin-bottom: 20px;
          }
          .store-info {
            flex: 1.5;
          }
          .store-name {
            font-size: ${16 * scale}px;
            font-weight: bold;
            color: #000000;
            margin: 0 0 4px 0;
            letter-spacing: 0.5px;
            text-transform: uppercase;
          }
          .invoice-title-col {
            flex: 1;
            text-align: right;
          }
          .invoice-title {
            font-size: ${20 * scale}px;
            font-weight: bold;
            color: #000000;
            margin: 0 0 10px 0;
            letter-spacing: 1px;
          }
          .meta-table {
            float: right;
            border-collapse: collapse;
            font-size: ${11 * scale}px;
          }
          .meta-table td {
            padding: 2px 4px;
            white-space: nowrap;
          }
          .meta-label {
            font-weight: bold;
            color: #000000;
          }
          .card-box {
            border: 1px solid #000000;
            padding: 8px 12px;
            margin-bottom: 10px;
          }
          .card-box-title {
            font-weight: bold;
            text-transform: uppercase;
            padding-bottom: 4px;
            margin-bottom: 2px;
            font-size: ${11 * scale}px;
          }
          .data-table {
            width: 100%;
            /* Perbaikan ke-4 (html2canvas): separate, bukan collapse —
               garis collapse salah letak di HP (menembus teks header). */
            border-collapse: separate;
            border-spacing: 0;
            margin-bottom: 12px;
            table-layout: fixed;
          }
          .data-table th {
            border-bottom: 1.5px solid #000000;
            padding: 5px 6px;
            background: transparent;
            font-weight: bold;
            text-transform: uppercase;
            font-size: ${11 * scale}px;
            white-space: nowrap;
          }
          .bottom-container {
            display: flex;
            justify-content: space-between;
            margin-top: 10px;
            gap: 20px;
          }
          .bottom-left {
            flex: 1.4;
            display: flex;
            flex-direction: column;
            justify-content: space-between;
          }
          .terbilang-box {
            border: 1px solid #000000;
            padding: 8px;
            font-size: ${11 * scale}px;
            margin-bottom: 8px;
            background: #F9FAFB;
          }
          .transfer-box {
            border: 1px dashed #000000;
            padding: 8px;
            font-size: ${11 * scale}px;
            background: #F3F4F6;
          }
          .signature-box {
            text-align: center;
            margin-top: auto;
            align-self: flex-end;
            padding-right: 30px;
            font-size: ${11 * scale}px;
          }
          .signature-line {
            width: 120px;
            border-top: 1px solid #000000;
            margin-top: 45px;
            font-weight: bold;
          }
          .bottom-right {
            flex: 1;
          }
          .totals-table {
            width: 100%;
            border-collapse: separate;
            border-spacing: 0;
            border: 1px solid #000000;
          }
          .totals-table td {
            padding: 4px 6px;
            border: none;
          }
          .totals-label {
            font-weight: bold;
          }
          .grand-total-row {
            background: transparent;
            font-weight: bold;
            font-size: ${13 * scale}px;
          }
          .grand-total-row td {
            border-top: 1.5px solid #000000;
          }
          .footer-terms {
            text-align: center;
            margin-top: 14px;
            border-top: 2px solid #000000;
            padding-top: 8px;
            font-size: ${9 * scale}px;
            font-weight: bold;
            letter-spacing: 0.5px;
          }
        </style>
      </head>
      <body>
        <div class="container">
          <!-- ─── HEADER ─── -->
          ${layout.showHeader ? `
          <div class="header-box" style="align-items: center;">
            <div class="store-info" style="display: flex; align-items: center; gap: 15px;">
              ${layout.showLogo && logoUrl ? `
                <img src="${escapeHtml(logoUrl)}" style="width: 64px; height: 64px; object-fit: contain;" />
              ` : layout.showLogo ? `
                <div style="width: 48px; height: 48px; background-color: #DC2626; clip-path: polygon(50% 0%, 0% 100%, 100% 100%); display: flex; align-items: center; justify-content: center; position: relative; border-radius: 4px; overflow: hidden;">
                  <div style="width: 20px; height: 20px; background-color: #FFFFFF; clip-path: polygon(50% 0%, 0% 100%, 100% 100%); position: absolute; bottom: 0; left: 14px; margin-bottom: 2px;"></div>
                </div>
              ` : ''}
              <div>
                <div class="store-name" style="margin: 0; font-size: ${18 * scale}px; font-weight: bold; text-transform: uppercase;">${escapeHtml(displayStoreName)}</div>
                <div style="font-size: 11px; margin-top: 4px;">
                  ${store.address ? `${escapeHtml(store.address)}<br>` : ''}
                  ${store.phone ? `Phone: ${escapeHtml(store.phone)}` : ''}
                </div>
              </div>
            </div>
            <div class="invoice-title-col">
              <div class="invoice-title">INVOICE</div>
              <table class="meta-table">
                <tr>
                  <td class="meta-label">Number</td>
                  <td>: ${sale.invoiceNumber}</td>
                </tr>
                <tr>
                  <td class="meta-label">Date</td>
                  <td>: ${dateStr}</td>
                </tr>
                <tr>
                  <td class="meta-label">Payment</td>
                  <td>: ${escapeHtml(PAYMENT_LABEL[sale.paymentMethod] || sale.paymentMethod)}</td>
                </tr>
                <tr>
                  <td class="meta-label">Cashier</td>
                  <td>: ${escapeHtml(sale.cashier?.name || '-')}</td>
                </tr>
              </table>
            </div>
          </div>
          ` : ''}

          <!-- ─── CUSTOMER INFO ─── -->
          ${layout.showCustomerInfo ? `
            <div class="card-box">
              <div class="card-box-title">Customer Info</div>
              <div style="border-top: 1px solid #000000; margin-bottom: 6px;"></div>
              <table style="width: 100%; border-collapse: collapse;">
                <tr>
                  <td style="width: 12%; font-weight: bold;">Customer</td>
                  <td>: <b>${escapeHtml(sale.customer?.name || 'Umum')}</b></td>
                </tr>
                ${sale.customer?.phone ? `<tr><td style="font-weight: bold;">Phone</td><td>: ${escapeHtml(sale.customer.phone)}</td></tr>` : ''}
                ${sale.customer?.address ? `<tr><td style="font-weight: bold;">Address</td><td>: ${escapeHtml(sale.customer.address)}</td></tr>` : ''}
              </table>
            </div>
          ` : ''}

          <!-- ─── PRODUCTS TABLE ─── -->
          <table class="data-table">
            <thead>
              <tr>
                <th style="width: 5%; text-align: center;">No</th>
                <th style="width: 30%; text-align: left;">Description</th>
                <th style="width: 10%; text-align: center;">Qty</th>
                <th style="width: 12%; text-align: right;">Price</th>
                <th style="width: 12%; text-align: right;">Gross</th>
                <th style="width: 5%; text-align: center;">%</th>
                <th style="width: 12%; text-align: right;">Disc</th>
                <th style="width: 14%; text-align: right;">Net</th>
              </tr>
            </thead>
            <tbody>
              ${itemsHtml}
            </tbody>
          </table>

          <!-- ─── BOTTOM BLOCK ─── -->
          <div class="bottom-container">
            <div class="bottom-left">
              <div>
                <div class="terbilang-box">
                  <b>Terbilang:</b> <i>${terbilangStr}</i>
                </div>

                ${layout.showPaymentInfo && hasBankInfo ? `
                  <div class="transfer-box">
                    <b>REKENING BANK:</b><br>
                    ${escapeHtml(layout.bankName)}<br>
                    A/C: <b>${escapeHtml(layout.bankAccount)}</b><br>
                    A/N: <b>${escapeHtml(layout.bankHolder)}</b>
                  </div>
                ` : ''}
              </div>

              ${layout.showSignature ? `
                <div class="signature-box">
                  <div style="font-weight: bold; text-decoration: underline;">${escapeHtml(sale.cashier?.name || 'Authorized')}</div>
                  <div style="font-size: 9px; color: #4B5563; margin-top: 2px;">Authorized Signature</div>
                </div>
              ` : ''}
            </div>

            <div class="bottom-right">
              <table class="totals-table">
                <tr>
                  <td class="totals-label">Gross Total</td>
                  <td style="text-align: right; font-weight: bold;">${formatRupiah(sale.totalAmount)}</td>
                </tr>
                <tr>
                  <td class="totals-label">Discount</td>
                  <td style="text-align: right; color: #DC2626;">(${formatRupiah(sale.discount)})</td>
                </tr>
                <tr>
                  <td class="totals-label">Tax</td>
                  <td style="text-align: right;">${formatRupiah(sale.tax)}</td>
                </tr>
                <tr class="grand-total-row">
                  <td>Grand Total</td>
                  <td style="text-align: right; font-weight: bold;">${formatRupiah(sale.grandTotal)}</td>
                </tr>
                <tr>
                  <td class="totals-label">Paid</td>
                  <td style="text-align: right;">${formatRupiah(sale.paidAmount)}</td>
                </tr>
                <tr>
                  <td class="totals-label">Change</td>
                  <td style="text-align: right; font-weight: bold; color: #059669;">${formatRupiah(sale.changeAmount)}</td>
                </tr>
              </table>
            </div>
          </div>

          <!-- ─── TERMS / FOOTER ─── -->
          ${layout.showFooter ? `
            <div class="footer-terms">
              ${escapeHtml(layout.footerTerms)}
            </div>
          ` : ''}
        </div>
      </body>
      </html>
    `;
  }
};



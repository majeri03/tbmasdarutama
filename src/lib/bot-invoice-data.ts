/**
 * WS-4 (29 Nov 2026) — muat data invoice untuk endpoint bot gambar/PDF.
 *
 * Dipakai bersama GET /api/bot/invoices/[id]/image dan
 * GET /api/bot/invoices/[id]/pdf. Mencari penjualan berdasarkan id
 * database (cuid) ATAU nomor invoice (mis. INV-20261129-0001) —
 * fallback nomor invoice meniru GET /api/sales/[id]/invoice (item
 * 220: [id] di URL sering diisi nomor invoice, bukan id database).
 *
 * Select dibuat eksplisit dan MINIMAL: hanya field yang digambar di
 * invoice. TIDAK PERNAH me-select buyPrice (ada di Product),
 * salesmanId, salesmanFeeEnabled / salesmanFeePercent, password,
 * atau secret — jadi data itu tidak mungkin bocor lewat gambar/PDF.
 */
import prisma from "@/lib/prisma";
import { toNum } from "./bot-auth";
import {
  BotInvoiceSale,
  BotInvoiceStore,
  EMPTY_BOT_INVOICE_STORE,
} from "./bot-invoice";

export async function loadBotInvoice(
  idOrNumber: string
): Promise<{ sale: BotInvoiceSale; store: BotInvoiceStore } | null> {
  const sale = await prisma.sale.findFirst({
    where: { OR: [{ id: idOrNumber }, { invoiceNumber: idOrNumber }] },
    select: {
      invoiceNumber: true,
      saleDate: true,
      totalAmount: true,
      discount: true,
      tax: true,
      grandTotal: true,
      paymentMethod: true,
      paidAmount: true,
      changeAmount: true,
      status: true,
      customer: { select: { name: true, phone: true, address: true } },
      cashier: { select: { name: true } },
      saleItems: {
        orderBy: { createdAt: "asc" },
        select: {
          quantity: true,
          unitPrice: true,
          discount: true,
          subtotal: true,
          product: { select: { code: true, name: true } },
          unit: { select: { name: true } },
        },
      },
    },
  });

  if (!sale) return null;

  const storeRow = await prisma.storeSetting.findFirst({
    select: {
      name: true,
      tagline: true,
      address: true,
      phone: true,
      logoUrl: true,
      bankName: true,
      bankAccount: true,
      bankHolder: true,
      invoiceLayoutType: true,
      invoiceShowHeader: true,
      invoiceShowLogo: true,
      invoiceShowCustomerInfo: true,
      invoiceShowPaymentInfo: true,
      invoiceShowSignature: true,
      invoiceShowFooter: true,
      invoiceFooterTerms: true,
    },
  });

  const store: BotInvoiceStore = storeRow
    ? {
        name: storeRow.name ?? "",
        tagline: storeRow.tagline,
        address: storeRow.address,
        phone: storeRow.phone,
        logoUrl: storeRow.logoUrl,
        bankName: storeRow.bankName,
        bankAccount: storeRow.bankAccount,
        bankHolder: storeRow.bankHolder,
        layoutType: storeRow.invoiceLayoutType,
        showHeader: storeRow.invoiceShowHeader ?? true,
        showLogo: storeRow.invoiceShowLogo ?? true,
        showCustomerInfo: storeRow.invoiceShowCustomerInfo ?? true,
        showPaymentInfo: storeRow.invoiceShowPaymentInfo ?? true,
        showSignature: storeRow.invoiceShowSignature ?? true,
        showFooter: storeRow.invoiceShowFooter ?? true,
        footerTerms: storeRow.invoiceFooterTerms,
      }
    : EMPTY_BOT_INVOICE_STORE;

  return {
    sale: {
      invoiceNumber: sale.invoiceNumber,
      saleDate: sale.saleDate,
      totalAmount: toNum(sale.totalAmount) ?? 0,
      discount: toNum(sale.discount) ?? 0,
      tax: toNum(sale.tax) ?? 0,
      grandTotal: toNum(sale.grandTotal) ?? 0,
      paidAmount: toNum(sale.paidAmount) ?? 0,
      changeAmount: toNum(sale.changeAmount) ?? 0,
      paymentMethod: sale.paymentMethod,
      status: sale.status,
      customer: sale.customer
        ? {
            name: sale.customer.name,
            phone: sale.customer.phone,
            address: sale.customer.address,
          }
        : null,
      cashierName: sale.cashier?.name ?? "",
      // FIX AUDIT (9 Des 2026, LOG-702): guard relasi — produk/unit
      // yang dihapus paksa langsung di DB tidak boleh membuat invoice
      // bot 500 (hapus normal sudah diblokir FK/soft-delete, tapi jalur
      // ini satu-satunya di invoice bot tanpa guard).
      items: sale.saleItems.map((item) => ({
        name: item.product?.name ?? "(Produk dihapus)",
        code: item.product?.code ?? "-",
        quantity: item.quantity,
        unitName: item.unit?.name ?? "Unit",
        unitPrice: toNum(item.unitPrice) ?? 0,
        discount: toNum(item.discount) ?? 0,
        subtotal: toNum(item.subtotal) ?? 0,
      })),
    },
    store,
  };
}

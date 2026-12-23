"use server";

import { resolveActionSession } from "@/lib/utils/api";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import bcrypt from "bcryptjs";
import {
  createSaleSchema,
  saleFilterSchema,
  type CreateSaleInput,
  type SaleFilterInput,
} from "@/lib/validations/sale.schema";
import { revalidatePath } from "next/cache";
import { runIdempotentAction } from "@/lib/action-idempotency";
import { PaymentMethod, SaleStatus, Prisma } from "@prisma/client";
import { SaleFilters } from "@/types/sale";
import { requirePermission, type AuthSession } from "../utils/role";
import {
  loadCheckoutProducts,
  loadUnitNames,
  prepareCheckoutItems,
  computeGrandTotal,
  validatePaymentAndChange,
  decrementStockOrThrow,
  generateDebtNumber,
  recordCashIn,
  reverseCashIn,
  reverseSalePoints,
  adjustSaleCashMovement,
  adjustCustomerPoints,
  primaryQuantityOrThrow,
  withUniqueRetry,
} from "@/lib/utils/stock-units";
import { pointsEarnedForSale } from "@/lib/pure/points";
import { applySaleEditSnapshots } from "@/lib/pure/checkout";
import { salesmanFeeSnapshot } from "@/lib/utils/salesman-fee";
import { creditDueDate, witaDayStartUtc, witaDayEndUtc } from "@/lib/pure/wita-days";
import { nextInvoiceNumber } from "@/lib/pure/invoice-number";
import {
  confirmR2File,
  deleteR2FileByUrl,
  extractTagUrls,
} from "@/lib/utils/r2-tracking";
import { ensureUmumCustomer } from "@/lib/actions/customer.actions";
import {
  isVoidedPayment,
  reversalPaymentNumber,
  voidedPaymentNotes,
} from "@/lib/pure/debt-payment-void";

// WS-D (25 Nov 2026, batch 2 item 47): nomor invoice ada DUA format di
// database — POS menulis "INV/20261124-0003" (pos.actions.ts) sedangkan
// form penjualan menulis "INV-20261124-0003" (generateInvoiceNumber di
// file ini). Pencarian harus cocok dengan keduanya, apa pun pemisah yang
// diketik user; tanpa ini pencarian format yang satu mengembalikan 0 baris
// untuk invoice format yang lain.
function buildSaleSearchWhere(search: string): Prisma.SaleWhereInput {
  const term = search.trim();
  if (!term) return {};
  const variants = Array.from(
    new Set([
      term,
      term.split("/").join("-"),
      term.split("-").join("/"),
    ])
  );
  return {
    OR: variants.flatMap((v) => [
      { invoiceNumber: { contains: v, mode: "insensitive" } },
      { customer: { name: { contains: v, mode: "insensitive" } } },
      { customer: { code: { contains: v, mode: "insensitive" } } },
    ]),
  };
}

// WS-D (25 Nov 2026, batch 2 item 50): filter tanggal dari
// <input type="date"> datang sebagai tengah malam (00:00). Tanpa
// normalisasi, `lte` tanggal akhir mengecualikan SELURUH hari itu —
// rentang 23-24 Nov hanya mengembalikan penjualan 23 Nov. Samakan dengan
// perbaikan M-31 di src/app/api/sales/route.ts (endOfDay di sana);
// pemanggilan ganda tetap idempotent.
// FIX AUDIT (9 Des 2026, LOG-504): batas hari kalender WITA, bukan zona
// server (UTC di Vercel = 07:59 WITA keesokan hari). Dulu penjualan
// 9 Des 02:00 WITA tidak masuk filter dateFrom=2026-12-09 di daftar
// penjualan, tapi masuk laporan (WITA) — daftar vs laporan tidak cocok.
function startOfDay(d: Date): Date {
  return witaDayStartUtc(d);
}

function endOfDay(d: Date): Date {
  return witaDayEndUtc(d);
}

// WS-D (25 Nov 2026, batch 2 item 46): awal/akhir "hari ini" dalam WITA
// (Asia/Makassar, UTC+8, tanpa DST). Server (Vercel) berjalan di UTC —
// `new Date()` + setHours(0,0,0,0) menggeser batas hari 8 jam, sehingga
// penjualan pagi WITA jatuh di "kemarin" UTC dan kartu "Penjualan Hari
// Ini" tampil 0 padahal ada penjualan hari ini.
function todayWindowWita(): { start: Date; end: Date } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Makassar",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const get = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value);
  const startUtcMs =
    Date.UTC(get("year"), get("month") - 1, get("day"), 0, 0, 0) -
    8 * 60 * 60 * 1000;
  return { start: new Date(startUtcMs), end: new Date(startUtcMs + 24 * 60 * 60 * 1000) };
}

// FIX (25 Nov 2026, ws-j2 item 139): prefiks tanggal nomor dokumen memakai
// WITA (Asia/Makassar, UTC+8), bukan tanggal lokal server. Server Vercel
// berjalan di UTC, jadi dokumen yang dibuat 25 Nov pukul 00:xx-07:59 WITA
// sebelumnya mendapat nomor berprefiks 24 Nov. Nomor yang sudah terbit
// tidak diubah — hanya nomor baru yang memakai tanggal WITA.
function getWitaDatePrefix(date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Makassar",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const value = (type: string) =>
    parts.find((p) => p.type === type)?.value ?? "";
  return `${value("year")}${value("month")}${value("day")}`;
}

async function generateInvoiceNumber(): Promise<string> {
  const datePrefix = getWitaDatePrefix();

  // Round 2 P5 (e, WEB-QLT-04): JANGAN orderBy invoiceNumber desc —
  // itu urutan LEKSIKAL dan salah di atas 9.999 invoice/hari
  // ("INV-...-10000" < "INV-...-9999" secara leksikal). Ambil semua
  // nomor hari ini, hitung suffix NUMERIK maksimum (pure, teruji).
  const todays = await prisma.sale.findMany({
    where: {
      invoiceNumber: {
        startsWith: `INV-${datePrefix}`,
      },
    },
    select: { invoiceNumber: true },
  });
  return nextInvoiceNumber(
    todays.map((s: { invoiceNumber: string }) => s.invoiceNumber),
    datePrefix
  );
}

// Pengaman klik dobel form penjualan manual: kunci idempotency per
// niat dari klien; kiriman kedua kunci + isi sama di-replay dari
// snapshot hasil pertama. Route /api/sales sudah punya dedupe sendiri
// dan tidak mengoper kunci ke sini, jadi tidak dobel pengaman.
// Tanpa kunci, perilaku persis seperti dulu.
export async function createSale(
  data: CreateSaleInput,
  externalSession?: AuthSession | null,
  idempotencyKey?: string | null
): Promise<Awaited<ReturnType<typeof createSaleOnce>>> {
  const session = await resolveActionSession(externalSession);
  try {
    requirePermission(session, "CREATE_SALE");
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Gagal menyimpan transaksi",
    };
  }
  if (!session?.user?.id) {
    return { success: false, error: "Unauthorized. Please login first." };
  }
  return runIdempotentAction({
    key: idempotencyKey,
    action: "action:sale:create",
    userId: session.user.id,
    payload: data,
    run: () => createSaleOnce(data, externalSession),
  });
}

async function createSaleOnce(data: CreateSaleInput, externalSession?: AuthSession | null) {
  try {
    // Sesi dibaca ulang dari header (cookie NextAuth / Bearer mobile)
    // via resolveActionSession — externalSession tidak dipercaya
    // (12 Des 2026, lihat utils/api.ts).
    const session = await resolveActionSession(externalSession);
    requirePermission(session, "CREATE_SALE");

    if (!session?.user?.id) {
      return { success: false, error: "Unauthorized. Please login first." };
    }
    // FIX BUILD (22 Nov 2026, z3): id disimpan ke const di sini — di dalam
    // callback transaksi, TypeScript melupakan hasil cek session.user di
    // atas, jadi pemakaian session.user.id langsung selalu error.
    const userId = session.user.id;

    const cashier = await prisma.user.findUnique({
      where: { email: session.user.email || "" },
      select: { id: true, name: true, role: true, email: true },
    });

    if (!cashier) {
      return { success: false, error: "User tidak ditemukan di database" };
    }

    const validated = createSaleSchema.parse(data);

    // FIX QA (B-1/B-3/M-1/M-8/M-30): validasi & hitung ulang dari harga master.
    // Harga/total dari klien tidak lagi dipercaya; satuan harus milik produk itu.
    const customer = await prisma.customer.findUnique({
      where: { id: validated.customerId },
      select: { id: true, type: true },
    });
    if (!customer) {
      return { success: false, error: "Customer tidak ditemukan" };
    }

    // salesman wajib ada +
    // aktif kalau diisi. Dicatat internal saja — TIDAK PERNAH dicetak di
    // invoice/struk/surat jalan.
    if (validated.salesmanId) {
      const salesman = await prisma.salesman.findUnique({
        where: { id: validated.salesmanId },
        select: { id: true, isActive: true },
      });
      if (!salesman) {
        return { success: false, error: "Salesman tidak ditemukan" };
      }
      if (!salesman.isActive) {
        return { success: false, error: "Salesman sudah nonaktif, pilih salesman lain" };
      }
    }

    // pastikan SATU customer
    // Umum selalu ada supaya POS bisa auto-select untuk penjualan cepat.
    // Best-effort — kalau gagal, penjualan tetap jalan (POS akan
    // menanganinya saat getPOSCustomers dipanggil).
    const umumResult = await ensureUmumCustomer(session);
    if (!umumResult.success) {
      console.error("[CREATE_SALE] ensureUmumCustomer gagal:", umumResult.error);
    }

    const productIds = validated.items.map((i) => i.productId);
    const checkoutProducts = await loadCheckoutProducts(productIds);
    const unitNames = await loadUnitNames();
    let prepared;
    try {
      prepared = prepareCheckoutItems(validated.items, checkoutProducts, unitNames);
    } catch (e) {
      return { success: false, error: e instanceof Error ? e.message : "Item tidak valid." };
    }
    // FIX AUDIT (9 Des 2026, LOG-104): cap pajak 25% dihitung dari total
    // HITUNG-ULANG, bukan total kiriman klien. Refine Zod di skema memakai
    // data.totalAmount (dari klien) sehingga bisa di-bypass dengan
    // totalAmount raksasa; jalur bot sudah benar (bot/sales/route.ts:624).
    // Number(): di sandbox tsc validated.* terinfer unknown (client Prisma
    // belum ter-generate); di runtime ini sudah number.
    if (Number(validated.tax) > prepared.totalAmount * 0.25) {
      return { success: false, error: "Pajak maksimal 25% dari total." };
    }
    const totals = computeGrandTotal(prepared.totalAmount, validated.discount, validated.tax);
    let changeAmount: number;
    try {
      ({ changeAmount } = validatePaymentAndChange({
        paymentMethod: validated.paymentMethod,
        customerType: customer.type,
        grandTotal: totals.grandTotal,
        paidAmount: validated.paidAmount,
      }));
    } catch (e) {
      return { success: false, error: e instanceof Error ? e.message : "Pembayaran tidak valid." };
    }

    // Cek cepat stok (angka final tetap dicek atomik di dalam transaksi).
    for (const [productId, qtyPrimary] of prepared.qtyPrimaryByProduct.entries()) {
      const product = checkoutProducts.find((p) => p.id === productId);
      if (!product || product.currentStock < qtyPrimary) {
        return {
          success: false,
          error: `Stock ${product?.name || "Produk"} (${product?.code || ""}) tidak mencukupi. Tersedia: ${product?.currentStock ?? 0} (satuan utama), dibutuhkan: ${qtyPrimary}`,
        };
      }
    }

    // FIX AUDIT (9 Des 2026, LOG-103): simpan snapshot HPP per baris.
    const saleItemsData = prepared.lines.map((item) => ({
      productId: item.productId,
      unitId: item.unitId,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      discount: item.discount,
      subtotal: item.subtotal,
      buyPrice: item.buyPrice,
    }));

    // Nomor invoice dibuat fresh setiap percobaan (M-2 — tabrakan nomor diulang).
    const sale = await withUniqueRetry(async () => {
      const invoiceNumber = await generateInvoiceNumber();

      return prisma.$transaction(async (tx) => {
        // A0. Poin loyalitas (Round 2 P5b): hitung DI SINI supaya bisa
        // disimpan di Sale.pointsEarned (sumber kebenaran pembatalan/
        // edit). Syarat & rumus sama seperti dulu : HANYA
        // kalau poin aktif, pembayaran BUKAN CREDIT (lunas), customer
        // BUKAN UMUM, dan grandTotal > 0; poin = floor(grandTotal /
        // pointsRupiahPerPoint). Dihitung sekali, dipakai ulang di C2.
        const pointsSetting = await tx.storeSetting.findFirst({
          select: {
            pointsEnabled: true,
            pointsRupiahPerPoint: true,
            salesmanFeeEnabled: true,
            salesmanFeePercent: true,
          },
        });
        // Tidak ada baris pengaturan = pakai default schema (aktif, Rp 10.000/poin).
        const pointsEarned = pointsEarnedForSale({
          // as string: validated.* terinfer unknown bila tipe Prisma
          // belum ter-generate; di runtime ini sudah string.
          paymentMethod: validated.paymentMethod as string,
          customerType: customer.type,
          grandTotal: totals.grandTotal,
          pointsEnabled: pointsSetting?.pointsEnabled ?? true,
          rate: pointsSetting?.pointsRupiahPerPoint ?? 10000,
        });

        // A. Create Sale + Sale Items (Nested Write - Lebih Cepat)
        const newSale = await tx.sale.create({
          data: {
            invoiceNumber,
            customerId: validated.customerId,
            cashierId: cashier.id,
            totalAmount: prepared.totalAmount,
            discount: totals.discount,
            tax: totals.tax,
            grandTotal: totals.grandTotal,
            paymentMethod: validated.paymentMethod,
            paidAmount: validated.paidAmount,
            changeAmount,
            // Round 2 P5 (d, WEB-LOG-10): asal eksplisit.
            origin: "MANUAL",
            pointsEarned,
            status:
              validated.paymentMethod === PaymentMethod.CREDIT
                ? validated.paidAmount >= totals.grandTotal
                  ? SaleStatus.COMPLETED
                  : SaleStatus.PENDING
                : SaleStatus.COMPLETED,
            notes: validated.notes || null,
            // salesman tercatat
            // internal saja — TIDAK PERNAH dicetak di invoice/struk/DO.
            salesmanId: validated.salesmanId || null,
            // Snapshot fee saat dijual: mengubah persen global belakangan
            // tidak mengubah fee invoice ini.
            ...(validated.salesmanId ? salesmanFeeSnapshot(pointsSetting) : {}),
            // OPTIMASI: Simpan item langsung di sini (Nested Create)
            saleItems: {
              create: saleItemsData
            }
          },
          include: {
            customer: {
              select: { code: true, name: true, type: true },
            },
            cashier: {
              select: { name: true, email: true },
            },
            salesman: {
              select: { id: true, name: true },
            },
          },
        });

        // B. Kurangi stok atomik per produk (FIX QA B-1/B-2) + catat log.
        for (const [productId, qtyPrimary] of prepared.qtyPrimaryByProduct.entries()) {
          const product = checkoutProducts.find((p) => p.id === productId);
          await decrementStockOrThrow(tx, productId, qtyPrimary, product?.name || "Produk");
        }
        for (const item of prepared.lines) {
          await tx.stockMovement.create({
            data: {
              productId: item.productId,
              type: "OUT",
              quantity: item.qtyPrimary,
              notes: `Penjualan ${invoiceNumber}`,
              referenceType: "Sale",
              referenceId: newSale.id,
              createdById: userId,
            },
          });
        }

        // B2. Catat kas masuk (FIX QA M-7).
        await recordCashIn(tx, {
          amount: validated.paymentMethod === PaymentMethod.CREDIT ? validated.paidAmount : totals.grandTotal,
          description: `Penjualan ${invoiceNumber}`,
          userId: userId,
          // Round 2 P5 (c): tautan eksplisit ke penjualan.
          saleId: newSale.id,
        });

        // C. Create Customer Debt (Jika Credit) — hanya kalau ada sisa hutang (m-9).
        if (validated.paymentMethod === PaymentMethod.CREDIT) {
          const remainingDebt = totals.grandTotal - validated.paidAmount;
          if (remainingDebt > 0) {
            const debtNumber = await generateDebtNumber(tx);
            const debtStatus = validated.paidAmount > 0 ? "PARTIAL" : "UNPAID";
            await tx.customerDebt.create({
              data: {
                debtNumber,
                saleId: newSale.id,
                customerId: validated.customerId,
                totalDebt: totals.grandTotal,
                paidAmount: validated.paidAmount,
                remainingDebt,
                dueDate: creditDueDate(), // 30 hari, awal hari WITA (LOG-403)
                status: debtStatus,
                notes: `Utang dari penjualan ${invoiceNumber}`,
              },
            });
          }
        }

        // C2. Poin loyalitas: berikan poin yang sudah dihitung di A0
        // (dan sudah disimpan di Sale.pointsEarned di atas).
        if (pointsEarned > 0) {
          await tx.customer.update({
            where: { id: validated.customerId },
            data: { points: { increment: pointsEarned } },
          });
        }

        return newSale;
        },
        // Config Timeout: Beri waktu lebih (20 detik)
        { maxWait: 5000, timeout: 20000 }
      );
    });

    // Notifikasi order baru (dari paket perbaikan notifikasi — disatukan ke
    // sini supaya patch QA ini tidak menghapusnya; fire-and-forget).
    try {
      const { NotificationService } = await import("@/lib/services/notification.service");
      NotificationService.onNewOrder(
        sale.id,
        sale.invoiceNumber,
        sale.customer?.name ?? "Pelanggan",
        Number(sale.grandTotal),
      ).catch((e) => console.error("[Notif] Error notifying new sale:", e));
      NotificationService.checkLowStockForProductIds(productIds).catch((e) =>
        console.error("[Notif] Error checking low stock after sale:", e),
      );
    } catch (e) {
      console.error("[Notif] Order notification dispatch error (createSale):", e);
    }

    revalidatePath("/dashboard/pos");
    revalidatePath("/dashboard/sales");

    // Serialize Decimal ke Number agar aman di client
    const serializedSale = {
      ...sale,
      totalAmount: Number(sale.totalAmount),
      discount: Number(sale.discount),
      tax: Number(sale.tax),
      grandTotal: Number(sale.grandTotal),
      paidAmount: Number(sale.paidAmount),
      changeAmount: Number(sale.changeAmount),
    };

    return {
      success: true,
      data: serializedSale,
      message: `Transaksi ${sale.invoiceNumber} berhasil disimpan`,
    };

  } catch (error) {
    console.error("Create sale error:", error);
    if (error instanceof Error) {
      return { success: false, error: error.message };
    }
    return { success: false, error: "Gagal menyimpan transaksi" };
  }
}

export async function updateSale(saleId: string, data: CreateSaleInput, externalSession?: AuthSession | null) {
  try {
    // Sesi dibaca ulang dari header via resolveActionSession —
    // externalSession tidak dipercaya (12 Des 2026, lihat utils/api.ts).
    const session = await resolveActionSession(externalSession);
    // FIX (22 Nov 2026): EDIT_SALE (ADMIN+), bukan CREATE_SALE — KASIR tidak
    // boleh mengedit transaksi penjualan apa pun.
    requirePermission(session, "EDIT_SALE");

    if (!session?.user?.id) {
      return { success: false, error: "Unauthorized. Please login first." };
    }
    // FIX BUILD (22 Nov 2026, z3): id disimpan ke const di sini — di dalam
    // callback transaksi, TypeScript melupakan hasil cek session.user di
    // atas, jadi pemakaian session.user.id langsung selalu error.
    const userId = session.user.id;

    const cashier = await prisma.user.findUnique({
      where: { email: session.user.email || "" },
      select: { id: true, name: true, role: true, email: true },
    });

    if (!cashier) return { success: false, error: "User tidak ditemukan" };

    const validated = createSaleSchema.parse(data);

    // 1. Get existing sale with all relations
    const existingSale = await prisma.sale.findUnique({
      where: { id: saleId },
      include: {
        saleItems: true,
        deliveryOrder: {
            include: { deliveryItems: true }
        },
        customerDebts: true
      }
    });

    if (!existingSale) return { success: false, error: "Transaksi tidak ditemukan" };
    if (existingSale.status === "CANCELLED" || existingSale.status === "RETURN") {
        return { success: false, error: "Tidak dapat mengubah transaksi yang dibatalkan/return" };
    }

    // Reject if delivery order is IN_TRANSIT or DELIVERED
    if (existingSale.deliveryOrder && (existingSale.deliveryOrder.status === "IN_TRANSIT" || existingSale.deliveryOrder.status === "DELIVERED")) {
        return { success: false, error: "Tidak dapat mengubah transaksi karena Surat Jalan sudah di jalan (IN_TRANSIT) atau Selesai." };
    }

    // 2. Resolve Products & Units — FIX QA (B-1/M-1/M-3/M-8): hitung ulang dari
    // harga master, konversi ke satuan utama, cicilan lama dipertahankan.
    const customer = await prisma.customer.findUnique({
      where: { id: validated.customerId },
      select: { id: true, type: true },
    });
    if (!customer) return { success: false, error: "Customer tidak ditemukan" };

    const productIds = validated.items.map((i) => i.productId);
    const oldProductIds = existingSale.saleItems.map(i => i.productId);
    const allProductIds = Array.from(new Set([...productIds, ...oldProductIds]));

    const checkoutProducts = await loadCheckoutProducts(allProductIds);
    const unitNames = await loadUnitNames();
    const productMap = new Map(checkoutProducts.map((p) => [p.id, p]));

    let prepared;
    try {
      prepared = prepareCheckoutItems(validated.items, checkoutProducts, unitNames);
    } catch (e) {
      return { success: false, error: e instanceof Error ? e.message : "Item tidak valid." };
    }
    // Edit tidak me-repricing invoice lama: baris produk+satuan yang sama
    // mempertahankan harga jual & snapshot HPP saat transaksi dibuat,
    // walau harga master sudah berubah. Item baru memakai harga master.
    prepared = applySaleEditSnapshots(
      prepared,
      existingSale.saleItems.map(
        (item: {
          productId: string;
          unitId: string;
          unitPrice: unknown;
          buyPrice: unknown;
        }) => ({
        productId: item.productId,
        unitId: item.unitId,
        unitPrice: Number(item.unitPrice),
          buyPrice: Number(item.buyPrice),
        })
      )
    );
    const isAutoSaleEdit = existingSale.origin === "AUTO_DO";
    // FIX AUDIT (9 Des 2026, LOG-104): cap pajak 25% dari total
    // hitung-ulang (cermin createSale di atas; refine Zod memakai total
    // kiriman klien sehingga bisa di-bypass).
    // Number(): lihat createSale di atas — validated.* unknown di sandbox tsc.
    if (Number(validated.tax) > prepared.totalAmount * 0.25) {
      return { success: false, error: "Pajak maksimal 25% dari total." };
    }
    const totals = computeGrandTotal(prepared.totalAmount, validated.discount, validated.tax);
    let changeAmount: number;
    try {
      ({ changeAmount } = validatePaymentAndChange({
        paymentMethod: validated.paymentMethod,
        customerType: customer.type,
        grandTotal: totals.grandTotal,
        paidAmount: validated.paidAmount,
      }));
    } catch (e) {
      return { success: false, error: e instanceof Error ? e.message : "Pembayaran tidak valid." };
    }

    // Cicilan yang sudah dibayar tidak boleh hilang saat edit (M-3).
    const existingDebt = existingSale.customerDebts?.[0] ?? null;
    const preservedPaid = existingDebt ? Number(existingDebt.paidAmount) : 0;
    if (preservedPaid > totals.grandTotal) {
      return { success: false, error: `Total baru (Rp ${totals.grandTotal.toLocaleString("id-ID")}) lebih kecil dari yang sudah dibayar (Rp ${preservedPaid.toLocaleString("id-ID")}). Kurangi pembayaran dulu di menu Hutang sebelum mengedit.` };
    }
    const effectivePaid = validated.paymentMethod === PaymentMethod.CREDIT
      ? Math.max(preservedPaid, validated.paidAmount)
      : validated.paidAmount;

    // Round 2 P5 (a+b): poin lama vs poin baru. Dihitung di luar tx
    // supaya bisa disimpan di data update sale (langkah B); penyesuaian
    // poin ke customer tetap di dalam tx (langkah G).
    const pointsSetting = await prisma.storeSetting.findFirst({
      select: { pointsEnabled: true, pointsRupiahPerPoint: true },
    });
    const pointsEnabled = pointsSetting?.pointsEnabled ?? true;
    const pointsRate = pointsSetting?.pointsRupiahPerPoint ?? 10000;
    const newPointsEarned = pointsEarnedForSale({
      paymentMethod: validated.paymentMethod as string,
      customerType: customer.type,
      grandTotal: totals.grandTotal,
      pointsEnabled,
      rate: pointsRate,
    });
    // Poin lama: pakai yang tersimpan; penjualan lama (pointsEarned=0)
    // dihitung ulang dari total/metode/customer lama (fallback).
    let oldPointsEarned = Number(existingSale.pointsEarned ?? 0);
    if (oldPointsEarned <= 0 && existingSale.customerId) {
      const oldCustomer = await prisma.customer.findUnique({
        where: { id: existingSale.customerId },
        select: { type: true },
      });
      oldPointsEarned = pointsEarnedForSale({
        paymentMethod: existingSale.paymentMethod,
        customerType: oldCustomer?.type ?? "UMUM",
        grandTotal: Number(existingSale.grandTotal),
        pointsEnabled,
        rate: pointsRate,
      });
    }

    // Calculate diff for stock (dalam satuan utama)
    const stockDiff = new Map<string, number>();
    for (const oldItem of existingSale.saleItems) {
      const oldProduct = productMap.get(oldItem.productId);
      const oldPu = oldProduct?.productUnits.find((pu) => pu.unitId === oldItem.unitId);
      if (!oldPu) {
        return { success: false, error: `Satuan lama untuk ${oldProduct?.name || "produk"} tidak ditemukan di master. Perbaiki data produk dulu sebelum mengedit transaksi ini.` };
      }
      let qtyPrimaryOld: number;
      try {
        qtyPrimaryOld = primaryQuantityOrThrow({
          quantity: oldItem.quantity,
          conversionValue: oldPu.conversionValue,
          productName: oldProduct?.name || "Produk",
          unitName: unitNames.get(oldItem.unitId) || "satuan",
        });
      } catch (e) {
        return { success: false, error: e instanceof Error ? e.message : "Item lama tidak valid." };
      }
      stockDiff.set(oldItem.productId, (stockDiff.get(oldItem.productId) || 0) - qtyPrimaryOld);
    }
    for (const [pId, qtyPrimary] of prepared.qtyPrimaryByProduct.entries()) {
      stockDiff.set(pId, (stockDiff.get(pId) || 0) + qtyPrimary);
    }

    // Verify stock availability. Penjualan otomatis DO (AUTO_DO) tidak
    // memotong stok saat edit — stok baru dipotong saat DO DELIVERED
    // sebesar qty terbaru — jadi cek & potong selisih dilewati.
    for (const [pId, diffQty] of isAutoSaleEdit ? [] : stockDiff.entries()) {
        if (diffQty > 0) {
            const product = productMap.get(pId);
            if (!product) return { success: false, error: `Produk tidak ditemukan` };
            if (product.currentStock < diffQty) {
                return { success: false, error: `Stock ${product.name} tidak mencukupi untuk penambahan.` };
            }
        }
    }

    // 3. Prepare new Sale Items (snapshot harga/HPP lama dipertahankan
    // oleh applySaleEditSnapshots di atas).
    const saleItemsData = prepared.lines.map((item) => ({
      productId: item.productId,
      unitId: item.unitId,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      discount: item.discount,
      subtotal: item.subtotal,
      buyPrice: item.buyPrice,
    }));

    // Round 2 P5 (d, WEB-LOG-10): penjualan otomatis DO dikenali dari
    // origin, bukan lagi prefix "Auto-Invoice DO:" di notes. Edit TIDAK
    // BOLEH menghapus prefix itu dari tampilan — tapi keputusan memakai
    // origin, jadi guard tetap benar walau notes diedit manual.
    const autoSalePrefix = isAutoSaleEdit
      ? (existingSale.notes?.match(/^Auto-Invoice DO:\s*\S+\.\s*/)?.[0] ?? "Auto-Invoice DO: ")
      : "";
    const finalNotes = !isAutoSaleEdit
      ? (validated.notes || existingSale.notes)
      : validated.notes
        ? (validated.notes.startsWith("Auto-Invoice DO:") ? validated.notes : `${autoSalePrefix}${validated.notes}`)
        : existingSale.notes;

    // 4. TRANSACTION
    const updatedSale = await withUniqueRetry(() => prisma.$transaction(async (tx) => {
        // A. Delete old Sale Items & Delivery Items
        await tx.saleItem.deleteMany({ where: { saleId } });
        if (existingSale.deliveryOrder) {
            await tx.deliveryItem.deleteMany({ where: { deliveryOrderId: existingSale.deliveryOrder.id } });
        }

        // B. Update Sale & Create new Sale Items (harga/total dari hitung ulang)
        const status = validated.paymentMethod === PaymentMethod.CREDIT
            ? (effectivePaid >= totals.grandTotal ? SaleStatus.COMPLETED : SaleStatus.PENDING)
            : SaleStatus.COMPLETED;

        const sale = await tx.sale.update({
            where: { id: saleId },
            data: {
                customerId: validated.customerId,
                totalAmount: prepared.totalAmount,
                discount: totals.discount,
                tax: totals.tax,
                grandTotal: totals.grandTotal,
                paymentMethod: validated.paymentMethod,
                paidAmount: effectivePaid,
                changeAmount,
                // Round 2 P5 (b): simpan poin baru hasil edit.
                pointsEarned: newPointsEarned,
                status,
                notes: finalNotes,
                saleItems: { create: saleItemsData }
            }
        });

        // C. Update Delivery Order Items if exists
        if (existingSale.deliveryOrder) {
            const deliveryItemsData = prepared.lines.map((item) => ({
                productId: item.productId,
                unitId: item.unitId,
                quantity: item.quantity,
            }));
            await tx.deliveryOrder.update({
                where: { id: existingSale.deliveryOrder.id },
                data: {
                    customerId: validated.customerId,
                    deliveryItems: { create: deliveryItemsData }
                }
            });
        }

        // D. Stock update & StockMovement Log (selisih dalam satuan utama;
        // penambahan dicek atomik supaya tidak minus kalau stok berubah bersamaan)
        for (const [pId, diffQty] of isAutoSaleEdit ? [] : stockDiff.entries()) {
            if (diffQty !== 0) {
                if (diffQty > 0) {
                  const product = checkoutProducts.find((p) => p.id === pId);
                  await decrementStockOrThrow(tx, pId, diffQty, product?.name || "Produk");
                } else {
                  await tx.product.update({
                    where: { id: pId },
                    data: { currentStock: { increment: -diffQty } },
                  });
                }

                await tx.stockMovement.create({
                    data: {
                        productId: pId,
                        type: diffQty > 0 ? "OUT" : "IN",
                        quantity: Math.abs(diffQty),
                        notes: `Edit Penjualan ${existingSale.invoiceNumber}`,
                        referenceType: "Sale Edit",
                        referenceId: saleId,
                        createdById: userId,
                    }
                });
            }
        }

        // E. Update Customer Debt (FIX QA M-3: cicilan yang sudah dibayar dipertahankan)
        if (validated.paymentMethod === PaymentMethod.CREDIT) {
            const remainingDebt = totals.grandTotal - effectivePaid;
            const debtStatus = remainingDebt <= 0 ? "PAID" : (effectivePaid > 0 ? "PARTIAL" : "UNPAID");

            if (existingDebt) {
                await tx.customerDebt.update({
                    where: { id: existingDebt.id },
                    data: {
                        customerId: validated.customerId,
                        totalDebt: totals.grandTotal,
                        paidAmount: effectivePaid,
                        remainingDebt,
                        status: debtStatus,
                    }
                });
            } else if (remainingDebt > 0) {
                const debtNumber = await generateDebtNumber(tx);
                await tx.customerDebt.create({
                    data: {
                        debtNumber,
                        saleId: sale.id,
                        customerId: validated.customerId,
                        totalDebt: totals.grandTotal,
                        paidAmount: effectivePaid,
                        remainingDebt,
                        status: debtStatus,
                        dueDate: creditDueDate(), // 30 hari, awal hari WITA (LOG-403)
                        notes: `Utang dari edit penjualan ${existingSale.invoiceNumber}`
                    }
                });
            }
        } else {
            if (existingDebt) {
                 await tx.customerDebt.update({
                    where: { id: existingDebt.id },
                    data: {
                        paidAmount: totals.grandTotal,
                        status: "PAID",
                        remainingDebt: 0,
                        notes: `[LUNAS KARENA EDIT METODE PEMBAYARAN KE ${validated.paymentMethod}]`
                    }
                });
            }
        }

        // F. FIX AUDIT (7 Des 2026, WEB-LOG-06): sesuaikan kas dengan
        // total/metode baru — dulu kas tercatat dari total lama.
        // FIX AUDIT (9 Des 2026, LOG-202/203): bagian kasir = total sudah
        // dibayar − cicilan yang sudah dibayar lewat menu utang
        // (baris DebtPayment). Rumus lama (effectivePaid − preservedPaid)
        // salah karena preservedPaid SUDAH termasuk uang muka kasir:
        // begitu ada cicilan, edit menghapus baris kas kasir (delta 0)
        // atau hanya mencatat tambahannya saja. Untuk non-CREDIT,
        // sisanya dianggap dibayar tunai sekarang: grandTotal − cicilan.
        const installmentsPaid = existingDebt
          ? Number(
              (
                await tx.debtPayment.aggregate({
                  where: { customerDebtId: existingDebt.id },
                  _sum: { amount: true },
                })
              )._sum.amount ?? 0
            )
          : 0;
        await adjustSaleCashMovement(tx, {
          invoiceNumber: existingSale.invoiceNumber,
          saleId,

          newCashInAmount:
            validated.paymentMethod === PaymentMethod.CREDIT
              // Number(): effectivePaid terinfer unknown bila tipe Prisma
              // belum ter-generate; di runtime ini sudah number.
              ? Number(effectivePaid) - installmentsPaid
              : totals.grandTotal - installmentsPaid,
          userId,
        });

        // G. Round 2 P5 (a): sesuaikan poin loyalitas dengan total/
        // metode/customer baru — dulu edit tidak menyentuh poin sama
        // sekali, jadi poin lama tetap menempel walau total berubah.
        // Kalau customer diganti, customer lama kehilangan poin lama
        // dan customer baru mendapat poin baru. Dijepit di 0 oleh
        // adjustCustomerPoints.
        if (existingSale.customerId === validated.customerId) {
          await adjustCustomerPoints(
            tx,
            validated.customerId as string | null,
            newPointsEarned - oldPointsEarned
          );
        } else {
          await adjustCustomerPoints(tx, existingSale.customerId, -oldPointsEarned);
          await adjustCustomerPoints(tx, validated.customerId as string | null, newPointsEarned);
        }

        return sale;
    // FIX (22 Nov 2026): bungkus transaksi dengan withUniqueRetry seperti
    // createSale/pos/createDeliveryOrder — tabrakan nomor hutang yang jarang
    // terjadi tidak lagi melempar P2002 mentah, tapi dicoba ulang.
    }, { maxWait: 10000, timeout: 30000 }));

    // FIX (22 Nov 2026, R2): kalau edit menghilangkan tag bukti transfer
    // lama, file lamanya harus ikut dihapus — kalau tidak, file itu yatim.
    for (const oldUrl of extractTagUrls(existingSale.notes, "BUKTI_TF")) {
      if (!finalNotes?.includes(oldUrl)) await deleteR2FileByUrl(oldUrl);
    }

    revalidatePath("/dashboard/pos");
    revalidatePath("/dashboard/sales");

    return {
      success: true,
      data: updatedSale,
      message: `Transaksi ${existingSale.invoiceNumber} berhasil diedit`,
    };

  } catch (error) {
    console.error("Update sale error:", error);
    return { success: false, error: error instanceof Error ? error.message : "Gagal mengedit transaksi" };
  }
}

export async function getSales(params?: SaleFilterInput, externalSession?: AuthSession | null) {
  try {
    const session = await resolveActionSession(externalSession);
    if (!session?.user) {
      return {
        success: false,
        error: "Unauthorized",
      };
    }
    requirePermission(session, "VIEW_SALES");

    // KEPUTUSAN PEMILIK (22 Nov 2026, pentest H6 — BY-DESIGN): KASIR BOLEH
    // membaca SEMUA penjualan toko (tanpa filter cashierId = dirinya
    // sendiri) karena kasir butuh data itu untuk bertransaksi. Jangan
    // membatasi ke sale miliknya sendiri.

    const validated = saleFilterSchema.parse(params || {});
    const {
      search,
      customerId,
      cashierId,
      paymentMethod,
      status,
      dateFrom,
      dateTo,
      page,
      limit,
      sortOrder,
    } = validated;

    const skip = (page - 1) * limit;
    const where: Prisma.SaleWhereInput = {};

    if (search) {
      // WS-D item 47: cocokkan nomor invoice (kedua format INV/... dan
      // INV-...) / nama / kode customer; lihat buildSaleSearchWhere.
      where.OR = buildSaleSearchWhere(search).OR;
    }

    if (customerId) where.customerId = customerId;
    if (cashierId) where.cashierId = cashierId;
    if (paymentMethod) where.paymentMethod = paymentMethod;
    if (status) where.status = status;

    if (dateFrom || dateTo) {
      // WS-D item 50: tanggal akhir INKLUSIF (akhir hari), bukan tengah
      // malam — tanpa ini seluruh penjualan di tanggal akhir hilang.
      where.createdAt = {};
      if (dateFrom) where.createdAt.gte = startOfDay(dateFrom);
      if (dateTo) where.createdAt.lte = endOfDay(dateTo);
    }

    const [sales, total] = await Promise.all([
      prisma.sale.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: sortOrder || "desc" },
        include: {
          customer: {
            select: {
              code: true,
              name: true,
              type: true,
            },
          },
          cashier: {
            select: {
              name: true,
              email: true,
            },
          },
          saleItems: {
            // FIXED: saleItems instead of items
            include: {
              product: {
                select: {
                  code: true,
                  name: true,
                },
              },
              unit: true, // FIXED: unit instead of productUnit
            },
          },
          customerDebts: {
            // FIX: plural customerDebts
            select: {
              id: true,
              totalDebt: true,
              paidAmount: true,
              remainingDebt: true,
              status: true,
            },
          },
          deliveryOrder: {
            select: {
              id: true,
              doNumber: true,
              status: true,
            },
          },
          // salesman yang dipilih di POS sudah
          // tersimpan di Sale.salesmanId, tapi tidak pernah dibaca kembali
          // — kolom SALES di daftar selalu "-". Include ini yang hilang.
          salesman: {
            select: {
              id: true,
              name: true,
            },
          },
        },
      }),
      prisma.sale.count({ where }),
    ]);

    // LINE 330-365, GANTI DENGAN KONSTRUKSI MANUAL:
    return {
      success: true,
      data: sales.map((sale) => {
        // Manual construct untuk menghindari spread operator
        const serializedSale = {
          id: sale.id,
          invoiceNumber: sale.invoiceNumber,
          customerId: sale.customerId,
          cashierId: sale.cashierId,
          saleDate: sale.saleDate,
          totalAmount: Number(sale.totalAmount),
          discount: Number(sale.discount),
          tax: Number(sale.tax),
          grandTotal: Number(sale.grandTotal),
          paymentMethod: sale.paymentMethod,
          paidAmount: Number(sale.paidAmount),
          changeAmount: Number(sale.changeAmount),
          notes: sale.notes,
          status: sale.status,
          createdAt: sale.createdAt,
          updatedAt: sale.updatedAt,

          // Customer (manual)
          customer: sale.customer
            ? {
                code: sale.customer.code,
                name: sale.customer.name,
                type: sale.customer.type,
              }
            : null,

          // Cashier (manual)
          cashier: {
            name: sale.cashier.name,
            email: sale.cashier.email,
          },

          // Sale Items (manual map)
          saleItems: sale.saleItems.map((item) => ({
            id: item.id,
            saleId: item.saleId,
            productId: item.productId,
            unitId: item.unitId,
            quantity: item.quantity,
            unitPrice: Number(item.unitPrice),
            discount: Number(item.discount),
            subtotal: Number(item.subtotal),
            createdAt: item.createdAt,
            product: {
              code: item.product.code,
              name: item.product.name,
            },
            unit: item.unit,
          })),

          // Customer Debt (manual construct - INI KUNCINYA!)
          customerDebt:
            sale.customerDebts && sale.customerDebts.length > 0
              ? {
                  id: sale.customerDebts[0].id,
                  totalDebt: Number(sale.customerDebts[0].totalDebt),
                  paidAmount: Number(sale.customerDebts[0].paidAmount),
                  remainingDebt: Number(sale.customerDebts[0].remainingDebt),
                  status: sale.customerDebts[0].status,
                }
              : null,

          // Delivery Order relation
          deliveryOrder: sale.deliveryOrder
            ? {
                id: sale.deliveryOrder.id,
                doNumber: sale.deliveryOrder.doNumber,
                status: sale.deliveryOrder.status,
              }
            : null,

          // Salesman (manual) — tanpa ini, kolom SALES selalu "-".
          salesman: sale.salesman
            ? {
                id: sale.salesman.id,
                name: sale.salesman.name,
              }
            : null,
        };

        return serializedSale;
      }),
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  } catch (error) {
    console.error("Get sales error:", error);
    // FIX PENTEST (22 Nov 2026, L27): kegagalan auth tetap dikembalikan
    // sebagai Unauthorized (bukan pesan generik).
    if (error instanceof Error && error.message.startsWith("Unauthorized")) {
      return { success: false, error: error.message };
    }
    return {
      success: false,
      error: "Gagal mengambil data penjualan",
    };
  }
}

export async function cancelSale(id: string, reason: string, externalSession?: AuthSession | null) {
  try {
    // Sesi dibaca ulang dari header via resolveActionSession —
    // externalSession tidak dipercaya (12 Des 2026, lihat utils/api.ts).
    const session = await resolveActionSession(externalSession);
    
    if (!session?.user) {
      return {
        success: false,
        error: "Unauthorized",
      };
    }
    // FIX BUILD (22 Nov 2026, z3): id disimpan ke const di sini — di dalam
    // callback transaksi, TypeScript melupakan hasil cek session.user di
    // atas, jadi pemakaian session.user.id langsung selalu error.
    const userId = session.user.id;
    
    if (session.user.role !== "SUPER_ADMIN" && session.user.role !== "ADMIN") {
      return {
        success: false,
        error: "Anda tidak memiliki akses untuk membatalkan transaksi",
      };
    }
    requirePermission(session, "CANCEL_SALE");

    const sale = await prisma.sale.findUnique({
      where: { id },
      include: {
        saleItems: true, // FIXED: saleItems
        deliveryOrder: true,
        customerDebts: true,
      },
    });

    if (!sale) {
      return {
        success: false,
        error: "Transaksi tidak ditemukan",
      };
    }

    if (sale.status === SaleStatus.CANCELLED) {
      return {
        success: false,
        error: "Transaksi sudah dibatalkan sebelumnya",
      };
    }

    if (sale.status === SaleStatus.RETURN) {
      return {
        success: false,
        error: "Transaksi yang sudah di-return tidak dapat dibatalkan",
      };
    }

    if (sale.deliveryOrder && (sale.deliveryOrder.status === "IN_TRANSIT" || sale.deliveryOrder.status === "DELIVERED")) {
      return {
        success: false,
        error: "Tidak dapat membatalkan transaksi karena Surat Jalan sedang dikirim (IN_TRANSIT) atau sudah terkirim (DELIVERED).",
      };
    }

    // Kredit ber-DP / sudah dicicil BOLEH dibatalkan: uang yang sudah
    // masuk dikembalikan lewat entri pembalik di transaksi bawah (kas
    // DP via reverseCashIn, tiap cicilan via baris pembayaran negatif
    // + kas keluar), stok dan poin juga dibalik. Dulu jalur ini
    // ditolak total dan pesan errornya menyuruh menghapus pembayaran
    // yang memang tidak bisa dihapus.

    // FIX (22 Nov 2026, stok hantu): penjualan otomatis DO TIDAK PERNAH
    // memotong stok (stok baru dipotong saat DO DELIVERED), jadi
    // membatalkannya tidak boleh mengembalikan stok — itu menciptakan stok
    // dari nol. Guard yang sama seperti di updateDeliveryStatus /
    // deleteDeliveryOrder. restoreItems dibiarkan kosong untuk auto-sale,
    // sehingga loop pengembalian di transaksi di bawah tidak jalan.
    // Round 2 P5 (d): asal eksplisit, bukan prefix notes.
    const isAutoSale = sale.origin === "AUTO_DO";

    // Hitung pengembalian stok dalam satuan utama (FIX QA B-1).
    const restoreItems: Array<{ productId: string; qtyPrimary: number; productName: string }> = [];
    if (!isAutoSale) {
      const productIds = Array.from(new Set(sale.saleItems.map((i) => i.productId)));
      const checkoutProducts = await loadCheckoutProducts(productIds);
      const unitNames = await loadUnitNames();
      for (const item of sale.saleItems) {
        const product = checkoutProducts.find((p) => p.id === item.productId);
        const pu = product?.productUnits.find((u) => u.unitId === item.unitId);
        if (!product || !pu) {
          return { success: false, error: `Satuan untuk ${product?.name || "produk"} tidak ditemukan di master. Perbaiki data produk dulu.` };
        }
        let qtyPrimary: number;
        try {
          qtyPrimary = primaryQuantityOrThrow({
            quantity: item.quantity,
            conversionValue: pu.conversionValue,
            productName: product.name,
            unitName: unitNames.get(item.unitId) || "satuan",
          });
        } catch (e) {
          return { success: false, error: e instanceof Error ? e.message : "Item tidak valid." };
        }
        restoreItems.push({ productId: item.productId, qtyPrimary, productName: product.name });
      }
    }

    await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      // Klaim di DALAM transaksi: dua admin batalkan bersamaan tidak boleh
      // mengembalikan stok 2x.
      const claimed = await tx.sale.updateMany({
        where: { id, status: { not: SaleStatus.CANCELLED } },
        data: { status: SaleStatus.CANCELLED },
      });
      if (claimed.count === 0) throw new Error("Transaksi sudah dibatalkan, muat ulang dulu.");
      await tx.sale.update({
        where: { id },
        data: {
          status: SaleStatus.CANCELLED,
          notes: `${sale.notes || ""}\n[CANCELLED] ${reason}`.trim(),
        },
      });

      // Kembalikan stok (satuan utama) + catat log. Untuk auto-sale
      // restoreItems kosong (lihat guard di atas), jadi loop ini tidak jalan.
      for (const item of restoreItems) {
        await tx.product.update({
          where: { id: item.productId },
          data: {
            currentStock: {
              increment: item.qtyPrimary,
            },
          },
        });

        await tx.stockMovement.create({
          data: {
            productId: item.productId,
            type: "IN",
            quantity: item.qtyPrimary,
            notes: `Pembatalan penjualan ${sale.invoiceNumber} - ${reason}`,
            referenceType: "Sale Cancellation",
            referenceId: sale.id,
            createdById: userId,
          },
        });
      }

      // Balikkan tiap cicilan piutang yang sudah masuk: baris
      // pembayaran pembalik (negatif) + kas keluar sebesar cicilan,
      // baris asli diberi tanda koreksi. Uang muka (DP) dibalik
      // terpisah oleh reverseCashIn di bawah. Pembayaran yang sudah
      // pernah dikoreksi dilewati supaya tidak dibalik dua kali.
      if (sale.paymentMethod === PaymentMethod.CREDIT) {
        for (const debt of sale.customerDebts) {
          const payments = await tx.debtPayment.findMany({
            where: { customerDebtId: debt.id },
            orderBy: { createdAt: "asc" },
          });
          for (const payment of payments) {
            if (isVoidedPayment(payment)) continue;
            const amount = Number(payment.amount);
            if (amount <= 0) continue;
            await tx.debtPayment.create({
              data: {
                paymentNumber: reversalPaymentNumber(payment.paymentNumber),
                customerDebtId: debt.id,
                amount: -amount,
                paymentMethod: payment.paymentMethod,
                paymentDate: new Date(),
                notes: `Pembalik pembayaran ${payment.paymentNumber} karena penjualan ${sale.invoiceNumber} dibatalkan: ${reason}`,
                adminId: userId,
              },
            });
            await tx.debtPayment.update({
              where: { id: payment.id },
              data: {
                notes: voidedPaymentNotes({
                  originalNotes: payment.notes,
                  reason: `penjualan ${sale.invoiceNumber} dibatalkan: ${reason}`,
                  actorId: userId,
                  at: new Date(),
                }),
              },
            });
            await tx.cashMovement.create({
              data: {
                type: "OUT",
                amount,
                description: `Pengembalian cicilan piutang ${debt.debtNumber} (${payment.paymentNumber}) — pembatalan penjualan ${sale.invoiceNumber}`,
                category: "Pembatalan Piutang",
                userId,
              },
            });
          }
        }
        // Hutang yang dibatalkan DIHAPUS, bukan ditandai PAID —
        // menandai PAID membuat laporan hutang salah. Baris pembayaran
        // + pembaliknya tetap ada sebagai jejak audit (tautannya jadi
        // kosong, nomor utang/invoice tertulis di notes).
        await tx.customerDebt.deleteMany({
          where: { saleId: sale.id },
        });
      }

      // Balikkan kas masuk dari penjualan ini (pasangan M-7).
      await reverseCashIn(tx, { invoiceNumber: sale.invoiceNumber, userId: userId, saleId: sale.id });

      // FIX AUDIT (7 Des 2026, WEB-LOG-05): kembalikan poin loyalitas
      // yang didapat dari penjualan ini (dijepit di 0).
      await reverseSalePoints(tx, {
        customerId: sale.customerId,
        paymentMethod: sale.paymentMethod,
        grandTotal: Number(sale.grandTotal),
        // Round 2 P5 (b): pakai poin tercatat, bukan tarif saat ini.
        pointsEarned: sale.pointsEarned,
      });

      // Update Delivery Order status to CANCELLED if exists
      if (sale.deliveryOrder) {
        await tx.deliveryOrder.update({
          where: { id: sale.deliveryOrder.id },
          data: {
            status: "CANCELLED",
            notes: `${sale.deliveryOrder.notes || ""}\n[DIBATALKAN KARENA TRANSAKSI DIBATALKAN: ${reason}]`.trim(),
          },
        });
      }
    });

    revalidatePath("/dashboard/pos");
    revalidatePath("/dashboard/sales");
    revalidatePath("/dashboard/delivery-orders");

    return {
      success: true,
      message: `Transaksi ${sale.invoiceNumber} berhasil dibatalkan`,
    };
  } catch (error) {
    console.error("Cancel sale error:", error);
    return {
      success: false,
      error: "Gagal membatalkan transaksi",
    };
  }
}

export async function getSalesStatistics(dateFrom?: Date, dateTo?: Date) {
  try {
    const session = await auth();
    
    if (!session?.user) {
      return {
        success: false,
        error: "Unauthorized",
      };
    }
    requirePermission(session, "VIEW_SALES");

    const where: Prisma.SaleWhereInput = {
      status: SaleStatus.COMPLETED,
    };

    if (dateFrom || dateTo) {
      where.createdAt = {};
      if (dateFrom) where.createdAt.gte = dateFrom;
      if (dateTo) where.createdAt.lte = dateTo;
    }

    const [totalSales, totalRevenue, salesByPaymentMethod] = await Promise.all([
      prisma.sale.count({ where }),
      prisma.sale.aggregate({
        where,
        _sum: {
          grandTotal: true,
        },
      }),
      prisma.sale.groupBy({
        by: ["paymentMethod"],
        where,
        _sum: {
          grandTotal: true,
        },
        _count: true,
      }),
    ]);

    return {
      success: true,
      data: {
        totalSales,
        totalRevenue: totalRevenue._sum.grandTotal || 0,
        salesByPaymentMethod,
      },
    };
  } catch (error) {
    console.error("Get sales statistics error:", error);
    return {
      success: false,
      error: "Gagal mengambil statistik penjualan",
    };
  }
}
// Get sale by ID for invoice preview
export async function getSaleById(saleId: string, externalSession?: AuthSession | null) {
  const session = await resolveActionSession(externalSession);
  try {
    // FIX PENTEST (22 Nov 2026, L27): requirePermission dipindah ke DALAM
    // try supaya kegagalan auth tidak lolos sebagai 500 generik.
    requirePermission(session, "VIEW_SALES");
    // KEPUTUSAN PEMILIK (22 Nov 2026, pentest H6 — BY-DESIGN): KASIR BOLEH
    // membaca invoice penjualan mana pun (butuh untuk transaksi). Bukan IDOR.
    const sale = await prisma.sale.findUnique({
      where: { id: saleId },
      include: {
        customer: {
          select: {
            code: true,
            name: true,
            type: true,
            phone: true,
            address: true,
          },
        },
        cashier: {
          select: {
            name: true,
            email: true,
          },
        },
        saleItems: {
          include: {
            product: {
              select: {
                code: true,
                name: true,
              },
            },
            unit: {
              // FIXED: unit instead of productUnit
              select: {
                name: true,
                symbol: true,
              },
            },
          },
        },
        customerDebts: {
          // TAMBAH INI
          select: {
            id: true,
            totalDebt: true,
            paidAmount: true,
            remainingDebt: true,
            status: true,
          },
        },
        // salesman tidak pernah dibaca kembali di
        // detail penjualan — include ini yang hilang.
        salesman: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    });

    if (!sale) {
      return {
        success: false,
        error: "Invoice tidak ditemukan",
      };
    }

    // Serialize all Decimal fields
    const serializedSale = {
      // Manual construct - TIDAK pakai spread operator
      id: sale.id,
      invoiceNumber: sale.invoiceNumber,
      customerId: sale.customerId,
      cashierId: sale.cashierId,
      saleDate: sale.saleDate,
      status: sale.status,
      paymentMethod: sale.paymentMethod,
      notes: sale.notes,
      createdAt: sale.createdAt,
      updatedAt: sale.updatedAt,

      // Convert Decimal fields
      totalAmount: parseFloat(sale.totalAmount.toString()),
      discount: parseFloat(sale.discount.toString()),
      tax: parseFloat(sale.tax.toString()),
      grandTotal: parseFloat(sale.grandTotal.toString()),
      paidAmount: parseFloat(sale.paidAmount.toString()),
      changeAmount: parseFloat(sale.changeAmount.toString()),

      // Customer
      customer: sale.customer,

      // Cashier
      cashier: sale.cashier,

      // Sale Items
      saleItems: sale.saleItems.map((item) => ({
        id: item.id,
        saleId: item.saleId,
        productId: item.productId,
        unitId: item.unitId,
        quantity: item.quantity,
        unitPrice: parseFloat(item.unitPrice.toString()),
        discount: parseFloat(item.discount.toString()),
        subtotal: parseFloat(item.subtotal.toString()),
        createdAt: item.createdAt,
        product: item.product,
        unit: item.unit,
      })),

      // Customer Debt (manual construct)
      customerDebt: sale.customerDebts?.[0]
        ? {
            id: sale.customerDebts[0].id,
            status: sale.customerDebts[0].status,
            totalDebt: parseFloat(sale.customerDebts[0].totalDebt.toString()),
            paidAmount: parseFloat(sale.customerDebts[0].paidAmount.toString()),
            remainingDebt: parseFloat(
              sale.customerDebts[0].remainingDebt.toString()
            ),
          }
        : null,

      // Salesman (manual) — tanpa ini, detail tidak membawa sales.
      salesman: sale.salesman
        ? {
            id: sale.salesman.id,
            name: sale.salesman.name,
          }
        : null,
    };

    return {
      success: true,
      data: serializedSale,
    };
  } catch (error) {
    console.error("Get sale error:", error);
    // FIX PENTEST (22 Nov 2026, L27): kegagalan auth tetap dikembalikan
    // sebagai Unauthorized (bukan pesan generik); error lain generik.
    if (error instanceof Error && error.message.startsWith("Unauthorized")) {
      return { success: false, error: error.message };
    }
    return { success: false, error: "Gagal mengambil data invoice" };
  }
}

export async function getSalesForTable(params?: SaleFilters) {
  try {
    const session = await auth();
    requirePermission(session, "VIEW_SALES");
   

    const validated = saleFilterSchema.parse(params || {});
    const {
      search,
      customerId,
      cashierId,
      paymentMethod,
      status,
      dateFrom,
      dateTo,
      page,
      limit,
    } = validated;

    const skip = (page - 1) * limit;
    const where: Prisma.SaleWhereInput = {};

    if (search) {
      // WS-D item 47: lihat buildSaleSearchWhere (format INV/... & INV-...).
      where.OR = buildSaleSearchWhere(search).OR;
    }

    if (customerId) where.customerId = customerId;
    if (cashierId) where.cashierId = cashierId;
    if (paymentMethod) where.paymentMethod = paymentMethod;
    if (status) where.status = status;

    if (dateFrom || dateTo) {
      // WS-D item 50: tanggal akhir INKLUSIF (akhir hari), bukan tengah malam.
      where.saleDate = {};
      if (dateFrom) where.saleDate.gte = startOfDay(dateFrom);
      if (dateTo) where.saleDate.lte = endOfDay(dateTo);
    }

    const [sales, total] = await Promise.all([
      prisma.sale.findMany({
        where,
        skip,
        take: limit,
        orderBy: { saleDate: "desc" },
        include: {
          customer: {
            select: {
              id: true,
              code: true,
              name: true,
              type: true,
            },
          },
          cashier: {
            select: {
              id: true,
              name: true,
            },
          },
          _count: {
            select: {
              saleItems: true,
            },
          },
        },
      }),
      prisma.sale.count({ where }),
    ]);

    const serialized = sales.map((sale) => ({
      ...sale,
      totalAmount: Number(sale.totalAmount),
      discount: Number(sale.discount),
      tax: Number(sale.tax),
      grandTotal: Number(sale.grandTotal),
      paidAmount: Number(sale.paidAmount),
      changeAmount: Number(sale.changeAmount),
    }));

    return {
      success: true,
      data: serialized,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  } catch (error) {
    console.error("Get sales error:", error);
    if (error instanceof Error && error.message.startsWith("Unauthorized")) {
      return { success: false, error: error.message };
    }
    return { success: false, error: "Gagal mengambil data penjualan" };
  }
}

export async function getTodaySalesStats() {
  try {
    const session = await auth();
    requirePermission(session, "VIEW_SALES");

    // WS-D (25 Nov 2026, batch 2 item 46 + 57): kartu harus cocok dengan
    // daftar — daftar menampilkan semua penjualan AKTIF (COMPLETED +
    // PENDING). Dulu hanya COMPLETED yang dihitung, sehingga Total 8
    // padahal daftar 9-10 baris, dan Pendapatan tidak berubah setelah
    // penjualan kredit (PENDING) baru. CANCELLED dikeluarkan dari SEMUA
    // total di halaman ini (item 57). RETURN tetap dikeluarkan seperti
    // sebelumnya — penanganan RETURN TIDAK diubah.
    const activeWhere: Prisma.SaleWhereInput = {
      status: { in: [SaleStatus.COMPLETED, SaleStatus.PENDING] },
    };
    // WS-D item 46: "Hari Ini" memakai hari WITA, bukan hari UTC server.
    const { start: todayStart, end: todayEnd } = todayWindowWita();

    const [totalSales, totalRevenue, todaySales, pendingSales] =
      await Promise.all([
        prisma.sale.count({
          where: activeWhere,
        }),
        prisma.sale.aggregate({
          where: activeWhere,
          _sum: { grandTotal: true },
        }),
        prisma.sale.count({
          where: {
            ...activeWhere,
            saleDate: { gte: todayStart, lt: todayEnd },
          },
        }),
        prisma.sale.count({
          where: { status: SaleStatus.PENDING },
        }),
      ]);

    return {
      success: true,
      data: {
        totalSales,
        totalRevenue: Number(totalRevenue._sum.grandTotal || 0),
        todaySales,
        pendingSales,
      },
    };
  } catch (error) {
    console.error("Get stats error:", error);
    return { success: false, error: "Gagal mengambil statistik" };
  }
}
export async function deleteSale(id: string, passwordInput?: string, externalSession?: AuthSession | null) {
  try {
    // Sesi dibaca ulang dari header via resolveActionSession —
    // externalSession tidak dipercaya (12 Des 2026, lihat utils/api.ts).
    const session = await resolveActionSession(externalSession);
    if (!session?.user?.id) {
      return { success: false, error: "Unauthorized" };
    }
    // FIX BUILD (22 Nov 2026, z3): id disimpan ke const di sini — di dalam
    // callback transaksi, TypeScript melupakan hasil cek session.user di
    // atas, jadi pemakaian session.user.id langsung selalu error.
    const userId = session.user.id;
    requirePermission(session, "DELETE_SALE");

    if (!passwordInput) {
      return { success: false, error: "Password konfirmasi wajib diisi!" };
    }

    const user = await prisma.user.findUnique({
      where: { id: session.user.id },
    });

    if (!user) {
      return { success: false, error: "User tidak ditemukan" };
    }

    const isPasswordCorrect = await bcrypt.compare(passwordInput, user.password);
    if (!isPasswordCorrect) {
      return { success: false, error: "Password konfirmasi salah!" };
    }

    const sale = await prisma.sale.findUnique({
      where: { id },
      include: {
        saleItems: true,
        deliveryOrder: true,
        customerDebts: true,
      },
    });

    if (!sale) {
      return { success: false, error: "Penjualan tidak ditemukan" };
    }

    if (sale.status === SaleStatus.CANCELLED) {
      return {
        success: false,
        error: "Penjualan sudah dibatalkan sebelumnya!",
      };
    }

    if (sale.deliveryOrder && (sale.deliveryOrder.status === "IN_TRANSIT" || sale.deliveryOrder.status === "DELIVERED")) {
      return {
        success: false,
        error: "Tidak dapat membatalkan transaksi karena Surat Jalan sedang di jalan (IN_TRANSIT) atau sudah DITERIMA.",
      };
    }

    if (sale.status === SaleStatus.RETURN) {
      return {
        success: false,
        error: "Penjualan yang sudah di-return tidak dapat dibatalkan",
      };
    }

    // Hapus permanen tetap ditolak bila hutang sudah dibayar sebagian:
    // penghapusan menghapus jejak auditnya. Jalur yang benar adalah
    // Pembatalan (cancelSale), yang mengembalikan DP/cicilan lewat
    // entri pembalik.
    const paidDebt = sale.customerDebts.find((d) => Number(d.paidAmount) > 0);
    if (paidDebt) {
      return {
        success: false,
        error: `Tidak dapat menghapus permanen: hutang ini sudah dibayar Rp ${Number(paidDebt.paidAmount).toLocaleString("id-ID")}. Gunakan menu Batalkan Transaksi — uang yang sudah masuk akan dikembalikan lewat entri pembalik.`,
      };
    }

    // FIX (22 Nov 2026, stok hantu): sama seperti cancelSale di atas —
    // penjualan otomatis DO tidak pernah memotong stok, jadi menghapusnya
    // tidak boleh mengembalikan stok. restoreItems dibiarkan kosong untuk
    // auto-sale, sehingga loop pengembalian di transaksi tidak jalan.
    // Round 2 P5 (d): asal eksplisit, bukan prefix notes.
    const isAutoSale = sale.origin === "AUTO_DO";

    // Hitung pengembalian stok dalam satuan utama (FIX QA B-1).
    const restoreItems: Array<{ productId: string; qtyPrimary: number }> = [];
    if (!isAutoSale) {
      const productIds = Array.from(new Set(sale.saleItems.map((i) => i.productId)));
      const checkoutProducts = await loadCheckoutProducts(productIds);
      const unitNames = await loadUnitNames();
      for (const item of sale.saleItems) {
        const product = checkoutProducts.find((p) => p.id === item.productId);
        const pu = product?.productUnits.find((u) => u.unitId === item.unitId);
        if (!product || !pu) {
          return { success: false, error: `Satuan untuk ${product?.name || "produk"} tidak ditemukan di master. Perbaiki data produk dulu.` };
        }
        let qtyPrimary: number;
        try {
          qtyPrimary = primaryQuantityOrThrow({
            quantity: item.quantity,
            conversionValue: pu.conversionValue,
            productName: product.name,
            unitName: unitNames.get(item.unitId) || "satuan",
          });
        } catch (e) {
          return { success: false, error: e instanceof Error ? e.message : "Item tidak valid." };
        }
        restoreItems.push({ productId: item.productId, qtyPrimary });
      }
    }

    // WS-D item 57 — Soft-cancel (Tutup Buku): TIDAK ADA hard-delete di
    // sini. Penjualan hanya diubah statusnya menjadi CANCELLED, barisnya
    // tetap tampil di daftar sebagai arsip "Dibatalkan"; stok dikembalikan
    // dan sisa piutang dibatalkan seperti sebelumnya.
    await prisma.$transaction(async (tx) => {
      // Klaim di DALAM transaksi (lihat cancelSale di atas).
      const claimed = await tx.sale.updateMany({
        where: { id, status: { not: SaleStatus.CANCELLED } },
        data: { status: SaleStatus.CANCELLED },
      });
      if (claimed.count === 0) throw new Error("Penjualan sudah dibatalkan sebelumnya, muat ulang dulu.");
      // 1. Update sale status to CANCELLED
      await tx.sale.update({
        where: { id },
        data: {
          status: SaleStatus.CANCELLED,
          notes: `${sale.notes || ""}\n[DIBATALKAN] Dibatalkan oleh Admin via Konfirmasi Password (Tutup Buku).`.trim(),
        },
      });

      // 2. Restore stock for each item (satuan utama). Untuk auto-sale
      // restoreItems kosong (lihat guard di atas), jadi loop ini tidak jalan.
      for (const item of restoreItems) {
        await tx.product.update({
          where: { id: item.productId },
          data: {
            currentStock: {
              increment: item.qtyPrimary,
            },
          },
        });

        // 3. Create stock movement log
        await tx.stockMovement.create({
          data: {
            productId: item.productId,
            type: "IN",
            quantity: item.qtyPrimary,
            notes: `Pembatalan Transaksi ${sale.invoiceNumber}`,
            referenceType: "Sale Cancellation",
            referenceId: sale.id,
            createdById: userId,
          },
        });
      }

      // 4. Hapus hutang (belum ada pembayaran) — bukan ditandai PAID (M-4).
      if (sale.paymentMethod === PaymentMethod.CREDIT) {
        await tx.customerDebt.deleteMany({
          where: { saleId: sale.id },
        });
      }

      // 4b. Balikkan kas masuk dari penjualan ini (pasangan M-7).
      await reverseCashIn(tx, { invoiceNumber: sale.invoiceNumber, userId: userId, saleId: sale.id });

      // FIX AUDIT (9 Des 2026, LOG-101): kembalikan poin loyalitas yang
      // didapat dari penjualan ini — cermin cancelSale (WEB-LOG-05).
      // deleteSale (Tutup Buku) sebelumnya tidak memanggil
      // reverseSalePoints sama sekali, jadi poin tetap menempel walau
      // penjualannya sudah dibatalkan.
      await reverseSalePoints(tx, {
        customerId: sale.customerId,
        paymentMethod: sale.paymentMethod,
        grandTotal: Number(sale.grandTotal),
        pointsEarned: sale.pointsEarned,
      });

      // 5. Update Delivery Order status to CANCELLED if exists
      if (sale.deliveryOrder) {
        await tx.deliveryOrder.update({
          where: { id: sale.deliveryOrder.id },
          data: {
            status: "CANCELLED",
            notes: `${sale.deliveryOrder.notes || ""}\n[DIBATALKAN KARENA TRANSAKSI DIBATALKAN]`.trim(),
          },
        });
      }
    });

    // FIX (22 Nov 2026, R2): hapus penjualan = hapus juga file bukti
    // transfernya. Sebelumnya file [BUKTI_TF] dibiarkan yatim di R2.
    for (const proofUrl of extractTagUrls(sale.notes, "BUKTI_TF")) {
      await deleteR2FileByUrl(proofUrl);
    }

    revalidatePath("/dashboard/sales");
    revalidatePath("/dashboard/delivery-orders");

    return {
      success: true,
      message: `Penjualan ${sale.invoiceNumber} berhasil dibatalkan (Tutup Buku)`,
    };
  } catch (error) {
    console.error("Delete sale error:", error);
    return { success: false, error: "Gagal memproses pembatalan penjualan" };
  }
}

/**
 * Update Bukti Transfer / Pembayaran atau Catatan Transaksi
 */
export async function updateSaleProof(
  saleId: string,
  proofUrl: string | null,
  customNotes?: string,
  externalSession?: AuthSession | null
) {
  try {
    // Sesi dibaca ulang dari header via resolveActionSession —
    // externalSession tidak dipercaya (12 Des 2026, lihat utils/api.ts).
    const session = await resolveActionSession(externalSession);
    if (!session?.user?.id) {
      return { success: false, error: "Unauthorized" };
    }
    // FIX BUILD (22 Nov 2026, z3): id/email disimpan ke const — di dalam
    // callback, TypeScript melupakan hasil cek session di atas.
    const userId = session.user.id;
    const userEmail = session.user.email;
    // FIX PENTEST (22 Nov 2026, H4): dulu VIEW_SALES — KASIR bisa menimpa
    // bukti bayar siapa pun. Sekarang EDIT_SALE (ADMIN+).
    requirePermission(session, "EDIT_SALE");

    const sale = await prisma.sale.findUnique({
      where: { id: saleId },
      // Round 2 P5 (d): origin dibutuhkan guard auto-sale di bawah.
      select: { id: true, notes: true, invoiceNumber: true, status: true, origin: true },
    });

    if (!sale) {
      return { success: false, error: "Transaksi tidak ditemukan" };
    }

    // FIX PENTEST (22 Nov 2026, H4): transaksi yang sudah dibatalkan /
    // di-return tidak boleh lagi diubah buktinya.
    if (sale.status === "CANCELLED" || sale.status === "RETURN") {
      return { success: false, error: "Tidak dapat mengubah bukti transaksi yang dibatalkan/return" };
    }

    // FIX (22 Nov 2026, R2): file lama dihapus SETELAH bukti baru
    // terkonfirmasi (lihat bawah). Sebelumnya tag diganti begitu saja —
    // file lama jadi yatim di R2 selamanya.
    const oldProofUrls = extractTagUrls(sale.notes, "BUKTI_TF");

    let existingNotes = sale.notes || "";
    // Hapus tag bukti lama jika ada
    existingNotes = existingNotes.replace(/\[BUKTI_TF\]:\s*[^\s\]\n]+/g, "").trim();

    if (customNotes !== undefined) {
      existingNotes = customNotes.trim();
    }

    let newNotes = proofUrl ? `${existingNotes} [BUKTI_TF]: ${proofUrl}`.trim() : existingNotes;

    // Round 2 P5 (d): jangan biarkan edit catatan menghapus prefix
    // "Auto-Invoice DO:" dari tampilan — keputusan auto-sale memakai
    // origin, tapi prefix dipertahankan supaya jejak DO tetap terbaca.
    // Kalau catatan baru tidak membawa prefix, tempel kembali prefix aslinya.
    if (sale.origin === "AUTO_DO" && !newNotes.startsWith("Auto-Invoice DO:")) {
      const prefix = sale.notes?.match(/^Auto-Invoice DO:\s*\S+\.\s*/)?.[0] ?? "Auto-Invoice DO: ";
      newNotes = `${prefix}${newNotes}`.trim();
    }

    // FIX PENTEST (22 Nov 2026, H4): konfirmasi file baru DULU dan pastikan
    // tercatat ACTIVE sebelum file lama dihapus. Kalau file baru tidak
    // tercatat (mis. gagal tulis R2File), file lama DIPERTAHANKAN — bukti
    // lama tidak boleh hilang sementara bukti baru belum tentu tersimpan.
    let newFileConfirmed = !proofUrl;
    if (proofUrl) {
      await confirmR2File(proofUrl, "PAYMENT_PROOF", saleId);
      const newRow = await prisma.r2File.findFirst({
        where: { url: proofUrl },
        select: { status: true },
      });
      newFileConfirmed = newRow?.status === "ACTIVE";
    }

    // FIX AUDIT (9 Des 2026, LOG-312): bukti yang gagal dikonfirmasi
    // DITOLAK (400), bukan ditulis ke notes dengan peringatan saja —
    // sebelumnya URL sembarang tetap tampil sebagai [BUKTI_TF] padahal
    // filenya belum tentu tersimpan. File lama tetap utuh.
    if (proofUrl && !newFileConfirmed) {
      return {
        success: false,
        error: "Bukti pembayaran tidak ditemukan di penyimpanan. Unggah ulang buktinya.",
      };
    }

    const updated = await prisma.sale.update({
      where: { id: saleId },
      data: { notes: newNotes },
    });

    // Hapus file bukti lama dari R2 (kecuali yang masih dipakai sebagai
    // bukti baru). Sampai di sini bukti baru sudah pasti terkonfirmasi
    // (LOG-312: yang tidak terkonfirmasi ditolak di atas).
    for (const oldUrl of oldProofUrls) {
      if (oldUrl !== proofUrl) await deleteR2FileByUrl(oldUrl);
    }

    // Jejak audit server-side (tidak ada tabel audit di schema): siapa,
    // kapan, penjualan apa, bukti lama -> bukti baru.
    console.info(
      `[AUDIT] Bukti sale ${sale.invoiceNumber} diubah oleh ${userEmail || userId || "unknown"}: ${oldProofUrls.join(", ") || "(tidak ada)"} -> ${proofUrl || "(dihapus)"}`
    );

    revalidatePath("/dashboard/sales");

    return {
      success: true,
      data: updated,
      message: "Bukti pembayaran berhasil diperbarui",
    };
  } catch (error) {
    console.error("[UPDATE_SALE_PROOF_ERROR]", error);
    return { success: false, error: "Gagal memperbarui bukti pembayaran" };
  }
}


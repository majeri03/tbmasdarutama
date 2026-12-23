"use server";

import { auth } from "@/lib/auth";
import { checkPageAccessDenied } from "@/lib/page-access-server";
import prisma from "@/lib/prisma";
import { generateSearchQuery } from "@/lib/utils/pos-helpers";
import { PaymentMethod, Prisma, SaleStatus } from "@prisma/client";
import { requirePermission } from "../utils/role";
import { CreateSaleInput, createSaleSchema } from "../validations/sale.schema";
import { revalidatePath } from "next/cache";
import { runIdempotentAction } from "@/lib/action-idempotency";
import {
  loadCheckoutProducts,
  loadUnitNames,
  prepareCheckoutItems,
  computeGrandTotal,
  validatePaymentAndChange,
  decrementStockOrThrow,
  generateDebtNumber,
  recordCashIn,
  withUniqueRetry,
} from "@/lib/utils/stock-units";
import { pointsEarnedForSale } from "@/lib/pure/points";
import { salesmanFeeSnapshot } from "@/lib/utils/salesman-fee";
import { creditDueDate } from "@/lib/pure/wita-days";
import { ensureUmumCustomer } from "@/lib/actions/customer.actions";
import { buyPriceForRole } from "@/lib/pure/buy-price-visibility";

// Jumlah produk per halaman POS (LOG-605).
// Sengaja TIDAK di-export: file ini "use server", dan Next.js hanya
// mengizinkan export fungsi async dari file server action — export const
// angka di sini membuat SELURUH modul gagal di-build Vercel
// ("The module has no exports at all", PR #5).
const POS_PAGE_SIZE = 20;

// Get products for POS — paginasi berbasis skip (LOG-605).
// Dulu `take: 20` tanpa skip/cursor: toko dengan >20 produk tidak pernah
// menampilkan produk ke-21+ di katalog (hanya lewat pencarian/barcode).
// Sekarang pemanggil bisa meminta halaman berikut dengan `skip`, dan
// `hasMore` memberi tahu apakah masih ada produk berikutnya.
export async function getPOSProducts(search?: string, categoryId?: string, skip = 0) {
  try {
    const session = await auth();

    if (!session?.user) {
      return {
        success: false,
        error: "Unauthorized",
      };
    }
    requirePermission(session, "ACCESS_POS");
    // Matriks Akses Halaman ditegakkan di server, bukan hanya tampilan.
    const pageDenied = await checkPageAccessDenied("pos");
    if (pageDenied) return pageDenied;

    //Proper typing
    const where: Prisma.ProductWhereInput = {
      isActive: true,
      currentStock: { gt: 0 },
    };

    // Search by barcode, code, or name
    if (search && search.trim()) {
      const searchQuery = generateSearchQuery(search);

      where.OR = [];
      if (searchQuery.barcode) {
        where.OR.push({
          barcode: { equals: searchQuery.barcode, mode: "insensitive" },
        });
      }
      if (searchQuery.code) {
        where.OR.push({
          code: { contains: searchQuery.code, mode: "insensitive" },
        });
      }
      if (searchQuery.name) {
        where.OR.push({
          name: { contains: searchQuery.name, mode: "insensitive" },
        });
      }
    }

    if (categoryId) {
      where.categoryId = categoryId;
    }

    const products = await prisma.product.findMany({
      where,
      take: POS_PAGE_SIZE + 1,
      skip,
      orderBy: { name: "asc" },
      include: {
        productUnits: {
          include: {
            unit: true,
          },
          orderBy: {
            isPrimary: "desc",
          },
        },
        productImages: {
          where: { isPrimary: true },
          take: 1,
        },
        category: {
          select: {
            name: true,
          },
        },
      },
    });

    //Convert Decimal to number before sending to client
    const hasMore = products.length > POS_PAGE_SIZE;
    const serializedProducts = products.slice(0, POS_PAGE_SIZE).map((product) => ({
      ...product,
      productUnits: product.productUnits.map((pu) => ({
        ...pu,
        // Harga beli hanya untuk ADMIN+; kasir menerima 0.
        buyPrice: buyPriceForRole(session.user.role, pu.buyPrice),
        sellPrice: parseFloat(pu.sellPrice.toString()),
      })),
    }));

    return {
      success: true,
      data: serializedProducts,
      hasMore,
    };
  } catch (error) {
    console.error("Get POS products error:", error);
    return {
      success: false,
      error: "Gagal mengambil data produk",
    };
  }
}

// Get product by barcode (for scanner) — cocokkan JUGA kode produk
// (BUG #25, batch 1b): halaman detail produk tidak punya field barcode
// terpisah, jadi kasir mengetik kode produk (mis. BB-0001) di input manual
// scanner. Sebelumnya hanya field `barcode` yang dicocokkan, sehingga
// produk berkode BB-0001 dengan stok tersedia tidak ketemu. Product tidak
// punya field SKU, jadi yang dicocokkan hanya barcode dan code.
export async function getProductByBarcode(barcode: string) {
  try {
    const session = await auth();

    if (!session?.user) {
      return {
        success: false,
        error: "Unauthorized",
      };
    }
    requirePermission(session, "ACCESS_POS");
    // Matriks Akses Halaman ditegakkan di server, bukan hanya tampilan.
    const pageDenied = await checkPageAccessDenied("pos");
    if (pageDenied) return pageDenied;
    const query = barcode.trim();
    const product = await prisma.product.findFirst({
      where: {
        OR: [
          { barcode: { equals: query, mode: "insensitive" } },
          { code: { equals: query, mode: "insensitive" } },
        ],
        isActive: true,
        currentStock: { gt: 0 },
      },
      include: {
        productUnits: {
          include: {
            unit: true,
          },
          orderBy: {
            isPrimary: "desc",
          },
        },
        productImages: {
          where: { isPrimary: true },
          take: 1,
        },
      },
    });

    if (!product) {
      return {
        success: false,
        error: "Produk tidak ditemukan atau stock habis",
      };
    }

    //Convert Decimal to number
    const serializedProduct = {
      ...product,
      productUnits: product.productUnits.map((pu) => ({
        ...pu,
        // Harga beli hanya untuk ADMIN+; kasir menerima 0.
        buyPrice: buyPriceForRole(session.user.role, pu.buyPrice),
        sellPrice: parseFloat(pu.sellPrice.toString()),
      })),
    };

    return {
      success: true,
      data: serializedProduct,
    };
  } catch (error) {
    console.error("Get product by barcode error:", error);
    return {
      success: false,
      error: "Gagal mencari produk",
    };
  }
}

// Get customers for selector (active only)
export async function getPOSCustomers(search?: string) {
  try {
    const session = await auth();

    if (!session?.user) {
      return {
        success: false,
        error: "Unauthorized",
      };
    }
    requirePermission(session, "ACCESS_POS");
    // Matriks Akses Halaman ditegakkan di server, bukan hanya tampilan.
    const pageDenied = await checkPageAccessDenied("pos");
    if (pageDenied) return pageDenied;

    // pastikan SATU customer
    // Umum selalu ada supaya POS bisa auto-select untuk penjualan cepat.
    // Best-effort — kalau gagal, daftar customer tetap dimuat apa adanya.
    try {
      await ensureUmumCustomer(session);
    } catch (e) {
      console.error("[POS] ensureUmumCustomer gagal:", e);
    }

    //FIXED: Proper typing
    const where: Prisma.CustomerWhereInput = {
      isActive: true,
    };

    if (search) {
      where.OR = [
        { code: { contains: search, mode: "insensitive" } },
        { name: { contains: search, mode: "insensitive" } },
        { phone: { contains: search, mode: "insensitive" } },
      ];
    }

    const customers = await prisma.customer.findMany({
      where,
      take: 20,
      orderBy: [{ code: "asc" }],
      select: {
        id: true,
        code: true,
        name: true,
        type: true,
        phone: true,
        // BUG #26 (batch 1b): saldo poin harus tampil di POS — sebelumnya
        // tidak ikut di-select, jadi customer pilihan dropdown selalu
        // membawa points undefined. Display saja; logika perolehan poin
        // tidak berubah.
        points: true,
      },
    });

    return {
      success: true,
      data: customers,
    };
  } catch (error) {
    console.error("Get POS customers error:", error);
    return {
      success: false,
      error: "Gagal mengambil data customer",
    };
  }
}
// Pengaman klik dobel POS: klien mengirim kunci idempotency per niat
// transaksi; kiriman kedua dengan kunci + isi yang sama di-replay dari
// snapshot hasil pertama, handler di bawah TIDAK jalan lagi (tidak ada
// penjualan/stok/kas/poin dobel). Tanpa kunci, perilaku persis seperti
// dulu. Snapshot dinolkan buyPrice-nya: harga beli tidak boleh ikut
// tersimpan / ter-replay ke kasir.
export async function createPosTransaction(
  data: CreateSaleInput,
  idempotencyKey?: string | null
): Promise<Awaited<ReturnType<typeof createPosTransactionOnce>>> {
  const session = await auth();
  if (!session?.user) return { success: false, error: "Unauthorized" };
  try {
    requirePermission(session, "ACCESS_POS");
  } catch {
    // Sama seperti handler lama: error izin tampil generik ke kasir.
    return { success: false, error: "Gagal memproses transaksi" };
  }
  return runIdempotentAction({
    key: idempotencyKey,
    action: "action:pos:create",
    userId: session.user.id,
    payload: data,
    run: () => createPosTransactionOnce(data),
    sanitizeSnapshot: (result) => {
      const snapshotData = (result as { data?: { saleItems?: Array<Record<string, unknown>> } }).data;
      if (!snapshotData?.saleItems) return result;
      return {
        ...result,
        data: {
          ...snapshotData,
          saleItems: snapshotData.saleItems.map((item) => ({ ...item, buyPrice: 0 })),
        },
      };
    },
  });
}

// Fungsi ini dikhususkan untuk POS agar cepat dan return datanya siap untuk Invoice
async function createPosTransactionOnce(data: CreateSaleInput) {
  try {
    const session = await auth();
    if (!session?.user) return { success: false, error: "Unauthorized" };
    requirePermission(session, "ACCESS_POS");
    // Matriks Akses Halaman ditegakkan di server, bukan hanya tampilan.
    const pageDenied = await checkPageAccessDenied("pos");
    if (pageDenied) return pageDenied;

    const validated = createSaleSchema.parse(data);

    // A. Validasi & hitung ulang dari harga master (FIX QA B-1/B-3/M-1/M-8/M-30).
    // Harga, diskon, dan total dari HP tidak lagi dipercaya mentah-mentah.
    const productIds = validated.items.map((i) => i.productId);
    const customer = await prisma.customer.findUnique({
      where: { id: validated.customerId },
      select: { id: true, type: true },
    });
    if (!customer) {
      return { success: false, error: "Customer tidak ditemukan." };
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

    const checkoutProducts = await loadCheckoutProducts(productIds);
    const unitNames = await loadUnitNames();
    let prepared;
    try {
      prepared = prepareCheckoutItems(validated.items, checkoutProducts, unitNames);
    } catch (e) {
      return { success: false, error: e instanceof Error ? e.message : "Item tidak valid." };
    }
    // FIX AUDIT (9 Des 2026, LOG-104): cap pajak 25% dari total
    // hitung-ulang (cermin createSale; refine Zod memakai total kiriman
    // klien sehingga bisa di-bypass).
    // Number(): lihat sale.actions.ts — validated.* unknown di sandbox tsc.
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
          error: `Stok ${product?.name || "Produk"} tidak cukup. Tersedia: ${product?.currentStock ?? 0} (satuan utama), dibutuhkan: ${qtyPrimary}.`,
        };
      }
    }

    // FIX (25 Nov 2026, ws-j2 item 139): prefiks tanggal nomor memakai WITA
    // (Asia/Makassar, UTC+8), bukan tanggal lokal server. Server Vercel
    // berjalan di UTC, jadi penjualan 25 Nov pukul 00:xx-07:59 WITA
    // sebelumnya mendapat nomor berprefiks 24 Nov. Nomor yang sudah terbit
    // tidak diubah — hanya nomor baru yang memakai tanggal WITA.
    const getWitaDatePrefix = (date = new Date()): string => {
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Makassar",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).formatToParts(date);
      const value = (type: string) =>
        parts.find((p) => p.type === type)?.value ?? "";
      return `${value("year")}${value("month")}${value("day")}`;
    };

    // B. Generate Invoice Helper
    const generateInvoiceNumber = async (tx: Prisma.TransactionClient) => {
        const prefix = `INV/${getWitaDatePrefix()}`;
        const lastSale = await tx.sale.findFirst({
            where: { invoiceNumber: { startsWith: prefix } },
            orderBy: { createdAt: 'desc' },
            select: { invoiceNumber: true }
        });
        const nextNum = lastSale ? parseInt(lastSale.invoiceNumber.split('-').pop() || '0') + 1 : 1;
        return `${prefix}-${String(nextNum).padStart(4, '0')}`;
    };

    // C. DATABASE TRANSACTION (diulang kalau nomor invoice tabrakan — M-2)
    const sale = await withUniqueRetry(() =>
      prisma.$transaction(async (tx) => {
        const invoiceNumber = await generateInvoiceNumber(tx);

        // 0. Poin loyalitas (Round 2 P5b): hitung DI SINI supaya bisa
        // disimpan di Sale.pointsEarned. Syarat & rumus sama seperti
        // createSale.
        const pointsSetting = await tx.storeSetting.findFirst({
          select: {
            pointsEnabled: true,
            pointsRupiahPerPoint: true,
            salesmanFeeEnabled: true,
            salesmanFeePercent: true,
          },
        });
        const pointsEarned = pointsEarnedForSale({
          // as string: lihat sale.actions.ts (A0).
          paymentMethod: validated.paymentMethod as string,
          customerType: customer.type,
          grandTotal: totals.grandTotal,
          pointsEnabled: pointsSetting?.pointsEnabled ?? true,
          rate: pointsSetting?.pointsRupiahPerPoint ?? 10000,
        });

        // 1. Create Sale + Items (Nested Write)
        const newSale = await tx.sale.create({
            data: {
                invoiceNumber,
                customerId: validated.customerId,
                cashierId: session.user.id,
                pointsEarned,
                // salesman
                // tercatat internal saja — tidak pernah dicetak.
                salesmanId: validated.salesmanId || null,
                // Snapshot fee saat dijual (persen global belakangan tidak
                // mengubah fee invoice ini).
                ...(validated.salesmanId ? salesmanFeeSnapshot(pointsSetting) : {}),
                totalAmount: prepared.totalAmount,
                discount: totals.discount,
                tax: totals.tax,
                grandTotal: totals.grandTotal,
                // Round 2 P5 (d, WEB-LOG-10): asal eksplisit.
                origin: "POS",
                paymentMethod: validated.paymentMethod,
                paidAmount: validated.paidAmount,
                changeAmount,
                status: (validated.paymentMethod === PaymentMethod.CREDIT && validated.paidAmount < totals.grandTotal)
                    ? SaleStatus.PENDING
                    : SaleStatus.COMPLETED,
                // FIX (22 Nov 2026): notes dari klien sebelumnya dibuang dan
                // selalu ditimpa "POS Transaction" — tag bukti transfer
                // [BUKTI_TF] dari POS web hilang. Pakai notes klien kalau ada.
                notes:
                  validated.notes && validated.notes.trim()
                    ? validated.notes.trim()
                    : "POS Transaction",
                saleItems: {
                    // FIX AUDIT (9 Des 2026, LOG-103): snapshot HPP.
                    create: prepared.lines.map((item) => ({
                        productId: item.productId,
                        unitId: item.unitId,
                        quantity: item.quantity,
                        unitPrice: item.unitPrice,
                        discount: item.discount,
                        subtotal: item.subtotal,
                        buyPrice: item.buyPrice,
                    }))
                }
            },
            include: {
                customer: true,
                cashier: { select: { name: true } },
                saleItems: {
                    include: { 
                        product: { select: { name: true, code: true } }, 
                        unit: { select: { name: true, symbol: true } } 
                    }
                }
            }
        });

        // 2. Kurangi stok secara atomik per produk (FIX QA B-1/B-2).
        // qtyPrimary sudah dalam satuan utama; updateMany bersyarat memastikan
        // stok tidak bisa minus kalau ada 2 kasir checkout bersamaan.
        for (const [productId, qtyPrimary] of prepared.qtyPrimaryByProduct.entries()) {
          const product = checkoutProducts.find((p) => p.id === productId);
          await decrementStockOrThrow(tx, productId, qtyPrimary, product?.name || "Produk");
        }
        // Catat log per baris item (jumlah dalam satuan utama)
        for (const item of prepared.lines) {
          await tx.stockMovement.create({
            data: {
              productId: item.productId,
              type: "OUT",
              quantity: item.qtyPrimary,
              referenceType: "POS_SALE",
              referenceId: newSale.id,
              createdById: session.user.id,
              notes: `POS ${invoiceNumber}`,
            },
          });
        }

        // 2b. Catat kas masuk (FIX QA M-7 — dulu checkout tidak pernah mencatat kas).
        await recordCashIn(tx, {
          amount: validated.paymentMethod === PaymentMethod.CREDIT ? validated.paidAmount : totals.grandTotal,
          description: `Penjualan ${invoiceNumber}`,
          userId: session.user.id,
          // Round 2 P5 (c): tautan eksplisit ke penjualan.
          saleId: newSale.id,
        });

        // 3. Handle Debt (Jika Kredit) — hanya kalau masih ada sisa hutang (m-9:
        // CREDIT yang langsung lunas tidak membuat baris hutang nol yang abadi).
        if (validated.paymentMethod === PaymentMethod.CREDIT) {
          const remainingDebt = totals.grandTotal - validated.paidAmount;
          if (remainingDebt > 0) {
            const debtStatus = validated.paidAmount > 0 ? "PARTIAL" : "UNPAID";
            await tx.customerDebt.create({
              data: {
                debtNumber: await generateDebtNumber(tx),
                saleId: newSale.id,
                customerId: validated.customerId,
                totalDebt: totals.grandTotal,
                paidAmount: validated.paidAmount,
                remainingDebt,
                dueDate: creditDueDate(), // 30 hari, awal hari WITA (LOG-403)
                status: debtStatus,
                notes: "POS Credit",
              },
            });
          }
        }

        // 3b. Poin loyalitas: berikan poin yang sudah dihitung di
        // langkah 0 (dan sudah disimpan di Sale.pointsEarned).
        if (pointsEarned > 0) {
          await tx.customer.update({
            where: { id: validated.customerId },
            data: { points: { increment: pointsEarned } },
          });
        }

        return newSale;
      }, { timeout: 15000 }) // Timeout 15s
    );

    // D1. Notifikasi order baru (dari paket perbaikan notifikasi — disatukan ke
    // sini supaya patch QA ini tidak menghapusnya; fire-and-forget).
    try {
      const { NotificationService } = await import("@/lib/services/notification.service");
      NotificationService.onNewOrder(
        sale.id,
        sale.invoiceNumber,
        sale.customer?.name ?? "Pelanggan",
        Number(sale.grandTotal),
      ).catch((e) => console.error("[Notif] Error notifying new POS order:", e));
      NotificationService.checkLowStockForProductIds(productIds).catch((e) =>
        console.error("[Notif] Error checking low stock after POS sale:", e),
      );
    } catch (e) {
      console.error("[Notif] Order notification dispatch error (POS):", e);
    }

    // D. Revalidate (Hanya path penting agar cepat)
    revalidatePath("/dashboard/pos"); 
    // Note: Kita tunda revalidate path lain (products/sales) jika dirasa membuat lambat, 
    // tapi idealnya tetap ada agar data sinkron.

    // E. SERIALIZE DATA (PENTING AGAR INVOICE MUNCUL CEPAT)
    // Mengubah semua Decimal ke Number sebelum dikirim ke Client
    const serializedSale = {
        ...sale,
        totalAmount: Number(sale.totalAmount),
        grandTotal: Number(sale.grandTotal),
        paidAmount: Number(sale.paidAmount),
        changeAmount: Number(sale.changeAmount),
        discount: Number(sale.discount),
        tax: Number(sale.tax),
        saleItems: sale.saleItems.map(item => ({
            ...item,
            // Snapshot HPP item tidak boleh bocor ke kasir.
            buyPrice: buyPriceForRole(session.user.role, item.buyPrice),
            unitPrice: Number(item.unitPrice),
            discount: Number(item.discount),
            subtotal: Number(item.subtotal),
            quantity: Number(item.quantity)
        }))
    };

    return { success: true, data: serializedSale };

  } catch (error) {
    console.error("Create POS Transaction Error:", error);
    // Sampaikan pesan validasi (mis. stok berubah) ke kasir; error teknis lain tetap generik.
    if (error instanceof Error && /Stok |tidak cukup|CREDIT|bayar|satuan utama/i.test(error.message)) {
      return { success: false, error: error.message };
    }
    return { success: false, error: "Gagal memproses transaksi" };
  }
}
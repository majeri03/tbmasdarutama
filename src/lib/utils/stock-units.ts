import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
// Round 2 (P1): logika murni tinggal di src/lib/pure/* dan diuji Vitest.
// Modul ini mengimpor ulang & mengekspor ulangnya supaya pemanggil lama
// (pos.actions, sale.actions, route bot, dst.) tidak berubah.
import { primaryQuantityOrThrow } from "@/lib/pure/checkout";
import { debtPaymentCashDetails } from "@/lib/pure/debt-cash";
import {
  validateDeliveryMaps,
  subtractSaleQuantitiesPure,
} from "@/lib/pure/delivery-reconciliation";
import { pointsEarnedForSale, pointsForSettledCreditSale } from "@/lib/pure/points";
export {
  toPrimaryQuantity,
  primaryQuantityOrThrow,
  prepareCheckoutItems,
  computeGrandTotal,
  validatePaymentAndChange,
} from "@/lib/pure/checkout";
export type {
  CheckoutUnit,
  CheckoutProduct,
  PreparedCheckoutItem,
} from "@/lib/pure/checkout";
// Import tipe lokal supaya anotasi di file ini tetap terketik
// (re-export di atas tidak membawa nama ke scope lokal).
import type { CheckoutProduct } from "@/lib/pure/checkout";

/**
 * Aturan satuan & checkout — FIX QA Nov 2026 (B-1, B-2, B-3, B-5, M-1, M-7, M-8).
 *
 * ATURAN SATUAN (penting, ini yang sempat membingungkan):
 * - Stok produk (currentStock) disimpan dalam SATUAN UTAMA (primary).
 *   Contoh: Semen Tonasa dihitung SAK, bukan Kg. Stok 15 = 15 Sak.
 * - conversionValue = jumlah satuan itu per 1 satuan utama.
 *   Contoh: Kg conversionValue-nya 50 (50 Kg = 1 Sak), Sak = 1, Dus = 10 (10 Pcs = 1 Dus).
 *   Ini sesuai data seed & validasi product.schema (primary harus conversionValue = 1).
 * - Maka jumlah dalam satuan utama = quantity / conversionValue (DIBAGI, bukan dikali).
 *   Kode lama di beberapa tempat memakai quantity * conversionValue — itu kebalik
 *   dan bisa membuat stok bertambah 5.000 dari terima 100 Kg.
 * - currentStock & StockMovement.quantity bertipe Int, jadi hasil konversi HARUS
 *   bilangan bulat. Kalau tidak bulat (mis. jual 10 Kg = 0,2 Sak), transaksi
 *   DITOLAK dengan pesan jelas — lebih baik ditolak daripada stok rusak diam-diam.
 *   Kalau mau jual eceran pecahan (10 Kg), butuh migrasi currentStock ke Decimal.
 */



/** Muat produk + satuannya untuk checkout (dipakai POS & penjualan manual). */
export async function loadCheckoutProducts(productIds: string[]): Promise<CheckoutProduct[]> {
  const products = await prisma.product.findMany({
    where: { id: { in: productIds } },
    select: {
      id: true,
      currentStock: true,
      name: true,
      code: true,
      productUnits: {
        select: {
          id: true,
          unitId: true,
          conversionValue: true,
          sellPrice: true,
          buyPrice: true,
          isPrimary: true,
        },
      },
    },
  });
  return products.map((p) => ({
    ...p,
    currentStock: Number(p.currentStock),
    productUnits: p.productUnits.map((pu) => ({
      ...pu,
      conversionValue: Number(pu.conversionValue),
      sellPrice: Number(pu.sellPrice),
      buyPrice: Number(pu.buyPrice),
    })),
  }));
}

export async function loadUnitNames(): Promise<Map<string, string>> {
  const units = await prisma.unit.findMany({ select: { id: true, name: true } });
  return new Map(units.map((u) => [u.id, u.name]));
}


/**
 * Validasi & hitung ulang item checkout dari harga master (M-1, M-8, M-30):
 * - productUnitId harus milik produk itu sendiri (tidak bisa pakai satuan produk lain)
 * - harga diambil dari master (sellPrice), BUKAN dari HP/klien
 * - diskon per item dibatasi maksimal = harga kotor item (tidak boleh negatif)
 * - jumlah dikonversi ke satuan utama (dibagi, harus bulat)
 */

/** Hitung grand total dari total item (diskon total & pajak dibatasi supaya tidak negatif). */
// BUG #23 (batch 1b): diskon & pajak dibulatkan SEKALI ke rupiah bulat
// (Math.round — sama seperti pembulatan formatCurrency di tampilan) sebelum
// dipakai menghitung grand total. Tanpa ini, diskon persen dari klien
// (cth. 5% x Rp2.550 = Rp127,50) tersimpan pecahan dan tampil beda Rp1
// dari total. Ini pengaman server-side untuk POS (createPosTransaction)
// maupun penjualan manual (createSale/updateSale): nilai yang tersimpan
// selalu rupiah bulat dan total = subtotal - diskon + pajak.

/**
 * Validasi pembayaran (B-3): dipakai POS & penjualan manual.
 * - CREDIT untuk pelanggan UMUM ditolak (hutang tanpa identitas tidak tertagih)
 * - Non-CREDIT (tunai/transfer/QRIS/kartu) harus lunas (paid >= grandTotal)
 * - CREDIT tidak boleh bayar lebih (paid > grandTotal = sisa hutang negatif)
 */

/**
 * Kurangi stok secara atomik: hanya berhasil kalau stok saat ini masih cukup
 * (B-2 — dua checkout bersamaan tidak bisa sama-sama lolos dan membuat stok negatif).
 * Kembalikan false kalau stok tidak cukup (kemungkinan berubah di tengah jalan).
 */
export async function atomicDecrementStock(
  tx: Prisma.TransactionClient,
  productId: string,
  qtyPrimary: number
): Promise<boolean> {
  const res = await tx.product.updateMany({
    where: { id: productId, currentStock: { gte: qtyPrimary } },
    data: { currentStock: { decrement: qtyPrimary } },
  });
  return res.count === 1;
}

export async function decrementStockOrThrow(
  tx: Prisma.TransactionClient,
  productId: string,
  qtyPrimary: number,
  productName: string
): Promise<void> {
  const ok = await atomicDecrementStock(tx, productId, qtyPrimary);
  if (!ok) {
    throw new Error(`Stok ${productName} tidak cukup atau berubah saat transaksi diproses. Coba lagi.`);
  }
}

/**
 * FIX AUDIT (round 2, WEB-LOG-04) — penyesuaian stok atomik.
 *
 * Masalah lama: `createStockAdjustment`, `deleteStockMovement`, dan
 * bot `stock/adjust` membaca stok lalu menulis stok baru di dalam
 * transaksi Read Committed (default Prisma). Dua adjustment bersamaan
 * bisa membaca nilai yang sama dan saling menimpa (lost update) —
 * komentar M-5 lama mengklaim transaksi menyelesaikan masalah, itu
 * TIDAK BENAR di Read Committed. Pola yang dipakai penjualan
 * (`atomicDecrementStock`, updateMany bersyarat) adalah pola yang
 * benar, jadi penyesuaian memakai pola yang sama:
 *
 * - `applyConditionalStockUpdate`: updateMany dengan
 *   `where: { id, currentStock: <nilai yang baru dibaca> }`. Kalau
 *   count 0, stok berubah di tengah jalan -> lempar STOCK_CONFLICT.
 * - `runWithStockConflictRetry`: ulangi seluruh transaksi (baca
 *   ulang dari DB, hitung ulang, tulis ulang) maksimal 3x bila kena
 *   STOCK_CONFLICT. Error lain langsung dilempar, tidak diulang.
 *
 * Dipakai di: bot `stock/adjust`, `createStockAdjustment`,
 * `deleteStockMovement`. Diuji tanpa DB di
 * `src/lib/utils/stock-adjustment-atomic.test.ts` (fake tx dengan
 * semantik updateMany bersyarat + simulasi dua adjustment bersamaan).
 */
export const STOCK_CONFLICT = "STOCK_CONFLICT";

export async function applyConditionalStockUpdate(
  tx: Prisma.TransactionClient,
  productId: string,
  expectedCurrentStock: number,
  newStock: number
): Promise<void> {
  const updated = await tx.product.updateMany({
    where: { id: productId, currentStock: expectedCurrentStock },
    data: { currentStock: newStock },
  });
  if (updated.count !== 1) throw new Error(STOCK_CONFLICT);
}

export async function runWithStockConflictRetry<T>(
  fn: () => Promise<T>,
  maxAttempts = 3
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (error) {
      if (
        error instanceof Error &&
        error.message === STOCK_CONFLICT &&
        attempt < maxAttempts - 1
      ) {
        lastError = error;
        continue;
      }
      throw error;
    }
  }
  throw lastError;
}

export type DeliveryReconciliationItem = {
  productId: string;
  unitId: string;
  quantity: number;
};

/**
 * FIX AUDIT (7 Des 2026, WEB-LOG-03) — rekonsiliasi item surat jalan
 * dengan item penjualan, dalam satuan utama.
 *
 * Masalah lama: item DO tidak pernah dicocokkan ke item sale. DO yang
 * itemnya beda/lebih banyak dari sale tetap bisa dibuat, dan saat
 * DELIVERED potongan stok dilewati seluruhnya begitu sale punya satu
 * movement OUT — selisih barang keluar gudang tanpa pengurangan stok.
 *
 * - aggregatePrimaryByProduct: agregasi qty-per-produk dalam satuan
 *   utama (DIBAGI conversionValue, harus bulat — sama seperti checkout).
 * - validateDeliveryItemsAgainstSale: tolak pembuatan DO bila ada produk
 *   yang tidak ada di sale, qty-nya melebihi qty sale produk itu, atau
 *   DO tidak memuat SELURUH barang sale (cek kelengkapan 12 Des 2026 —
 *   DO parsial mengunci sisa barang karena DeliveryOrder.saleId @unique;
 *   isi DO terikat sale kini diturunkan server dari saleItems).
 * - subtractSaleQuantities: kurangi kebutuhan stok DO dengan qty sale
 *   (per produk, satuan utama); selisih <= 0 dihapus dari map, jadi
 *   DELIVERED hanya memotong selisihnya. Dipakai HANYA bila sale sudah
 *   memotong stok saat dibuat; bila sale belum memotong (mis. auto-sale
 *   dari DO manual), potongan penuh DO tetap berlaku seperti dulu.
 *
 * `db` bisa `prisma` (validasi sebelum transaksi) atau `tx` (di dalam
 * transaksi DELIVERED) — keduanya punya delegate yang sama.
 */
export async function aggregatePrimaryByProduct(
  db: Prisma.TransactionClient | typeof prisma,
  items: DeliveryReconciliationItem[]
): Promise<Map<string, { qtyPrimary: number; name: string }>> {
  const productIds = Array.from(new Set(items.map((i) => i.productId)));
  const [units, products, unitNames] = await Promise.all([
    db.productUnit.findMany({
      where: { productId: { in: productIds } },
      select: { productId: true, unitId: true, conversionValue: true },
    }),
    db.product.findMany({
      where: { id: { in: productIds } },
      select: { id: true, name: true },
    }),
    loadUnitNames(),
  ]);
  const conversionByKey = new Map<string, number>(
    units.map((u: { productId: string; unitId: string; conversionValue: unknown }) => [
      `${u.productId}-${u.unitId}`,
      Number(u.conversionValue),
    ])
  );
  const nameById = new Map<string, string>(
    products.map((p: { id: string; name: string }) => [p.id, p.name])
  );
  const out = new Map<string, { qtyPrimary: number; name: string }>();
  for (const item of items) {
    const productName = nameById.get(item.productId) || "Produk";
    const conversionValue = conversionByKey.get(
      `${item.productId}-${item.unitId}`
    );
    if (conversionValue === undefined) {
      throw new Error(
        `Satuan untuk ${productName} tidak ditemukan di master.`
      );
    }
    const qtyPrimary = primaryQuantityOrThrow({
      quantity: item.quantity,
      conversionValue,
      productName,
      unitName: unitNames.get(item.unitId) || "satuan",
    });
    const prev = out.get(item.productId);
    out.set(item.productId, {
      qtyPrimary: (prev?.qtyPrimary ?? 0) + qtyPrimary,
      name: productName,
    });
  }
  return out;
}

async function aggregateSalePrimaryByProduct(
  db: Prisma.TransactionClient | typeof prisma,
  saleId: string
): Promise<Map<string, { qtyPrimary: number; name: string }>> {
  const saleItems = await db.saleItem.findMany({
    where: { saleId },
    select: { productId: true, unitId: true, quantity: true },
  });
  return aggregatePrimaryByProduct(
    db,
    saleItems.map((s: { productId: string; unitId: string; quantity: unknown }) => ({
      productId: s.productId,
      unitId: s.unitId,
      quantity: Number(s.quantity),
    }))
  );
}

export async function validateDeliveryItemsAgainstSale(
  db: Prisma.TransactionClient | typeof prisma,
  saleId: string,
  items: DeliveryReconciliationItem[]
): Promise<void> {
  const [saleQty, doQty] = await Promise.all([
    aggregateSalePrimaryByProduct(db, saleId),
    aggregatePrimaryByProduct(db, items),
  ]);
  // Perbandingan murni diuji di src/lib/pure/delivery-reconciliation.test.ts.
  validateDeliveryMaps(saleQty, doQty);
}

export async function subtractSaleQuantities(
  db: Prisma.TransactionClient | typeof prisma,
  saleId: string,
  needByProduct: Map<string, { qtyPrimary: number; name: string }>
): Promise<void> {
  const saleQty = await aggregateSalePrimaryByProduct(db, saleId);
  // Pengurangan murni diuji di src/lib/pure/delivery-reconciliation.test.ts.
  subtractSaleQuantitiesPure(needByProduct, saleQty);
}

/** Nomor hutang pelanggan (dipakai POS & penjualan manual; retry di luar menangani tabrakan). */
export async function generateDebtNumber(tx: Prisma.TransactionClient): Promise<string> {
  const lastDebt = await tx.customerDebt.findFirst({
    where: { debtNumber: { startsWith: "DEBT-CUST-" } },
    orderBy: { createdAt: "desc" },
    select: { debtNumber: true },
  });
  if (!lastDebt) return "DEBT-CUST-001";
  const lastNumber = parseInt(lastDebt.debtNumber.split("-")[2]);
  const next = (Number.isFinite(lastNumber) ? lastNumber : 0) + 1;
  return `DEBT-CUST-${String(next).padStart(3, "0")}`;
}

export function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: string }).code === "P2002"
  );
}

/**
 * Ulangi satu operasi kalau gagal karena nomor unik tabrakan (M-2 — dua transaksi
 * bersamaan bisa menghasilkan nomor invoice/hutang yang sama). Transaksi yang gagal
 * di-rollback penuh oleh Prisma, jadi aman diulang.
 */
export async function withUniqueRetry<T>(fn: () => Promise<T>, maxAttempts = 4): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (e) {
      if (!isUniqueViolation(e) || attempt === maxAttempts - 1) throw e;
      lastError = e;
    }
  }
  throw lastError;
}

/** Catat kas masuk dari penjualan (M-7 — dulu checkout tidak pernah mencatat kas). */
export async function recordCashIn(
  tx: Prisma.TransactionClient,
  args: { amount: number; description: string; userId: string; saleId?: string | null }
): Promise<void> {
  if (args.amount <= 0) return;
  await tx.cashMovement.create({
    data: {
      type: "IN",
      amount: args.amount,
      description: args.description,
      category: "Penjualan",
      userId: args.userId,
      // Round 2 P5 (c): tautan eksplisit ke penjualan.
      saleId: args.saleId ?? null,
    },
  });
}

/**
 * FIX AUDIT (7 Des 2026, WEB-LOG-01) — catat kas dari pembayaran utang.
 * Dulu pembayaran piutang / utang supplier TIDAK PERNAH mencatat
 * CashMovement, jadi buku kas tidak cocok dengan uang masuk/keluar.
 * Dipanggil DI DALAM transaksi yang sama dengan pencatatan pembayaran,
 * supaya kas & sisa utang selalu konsisten (gagal satu = gagal semua).
 * - Piutang pelanggan -> type "IN", kategori "Pelunasan Piutang".
 * - Utang supplier -> type "OUT", kategori "Pembayaran Utang Supplier".
 * - Metode non-tunai (TRANSFER/QRIS/dll) TETAP dicatat, dengan kategori
 *   yang dibedakan ("... (TRANSFER)") — bukan dilewati diam-diam.
 * Deskripsi selalu menyebut nomor utang + nomor pembayaran, supaya
 * baris kas bisa dilacak balik ke DebtPayment-nya.
 */
export async function recordDebtPaymentCash(
  tx: Prisma.TransactionClient,
  args: {
    kind: "customer" | "supplier";
    amount: number;
    debtNumber: string;
    paymentNumber: string;
    paymentMethod: string;
    userId: string;
  }
): Promise<void> {
  // Pemetaan murni diuji di src/lib/pure/debt-cash.test.ts.
  const details = debtPaymentCashDetails(args);
  if (!details) return;
  await tx.cashMovement.create({
    data: {
      type: details.type,
      amount: args.amount,
      description: details.description,
      category: details.category,
      userId: args.userId,
    },
  });
}

/**
 * Beri poin loyalitas saat piutang penjualan kredit lunas.
 * Penjualan kredit tidak dapat poin saat dibuat; hak poinnya sama
 * seperti penjualan tunai sebesar grandTotal, diberikan sekali saat
 * lunas. Sale.pointsEarned menjadi penanda supaya tidak dobel, dan
 * pembatalan sesudahnya mengembalikan jumlah yang benar.
 * Dipanggil di dalam transaksi pembayaran yang melunaskan piutang.
 */
export async function awardSettledCreditPoints(
  tx: Prisma.TransactionClient,
  saleId: string
): Promise<number> {
  const sale = await tx.sale.findUnique({
    where: { id: saleId },
    select: {
      customerId: true,
      grandTotal: true,
      pointsEarned: true,
      customer: { select: { type: true } },
    },
  });
  if (!sale?.customerId) return 0;

  const setting = await tx.storeSetting.findFirst({
    select: { pointsEnabled: true, pointsRupiahPerPoint: true },
  });
  const due = pointsForSettledCreditSale({
    customerType: sale.customer?.type,
    grandTotal: Number(sale.grandTotal),
    alreadyEarned: Number(sale.pointsEarned ?? 0),
    pointsEnabled: setting?.pointsEnabled ?? true,
    rate: setting?.pointsRupiahPerPoint ?? 10000,
  });
  if (due <= 0) return 0;

  await tx.customer.update({
    where: { id: sale.customerId },
    data: { points: { increment: due } },
  });
  await tx.sale.update({
    where: { id: saleId },
    data: { pointsEarned: { increment: due } },
  });
  return due;
}

/**
 * FIX AUDIT (7 Des 2026, WEB-LOG-05) — kembalikan poin loyalitas saat
 * penjualan dibatalkan.
 * Round 2 P5 (b): jumlah poin yang dikembalikan diambil dari
 * `args.pointsEarned` (= Sale.pointsEarned, tercatat saat penjualan
 * dibuat) — tarif saat ini TIDAK relevan lagi. Kalau tidak ada
 * (penjualan lama, sebelum kolom ini ada), hitung ulang dari
 * grandTotal + tarif saat ini (perilaku lama; perkiraan, karena tarif
 * saat create tidak tercatat). Poin hanya pernah didapat bila SEMUA
 * syarat create terpenuhi: pembayaran BUKAN CREDIT, customer BUKAN
 * UMUM, grandTotal > 0, poin aktif, rate > 0.
 * Pengurangan dijepit di 0 (lihat adjustCustomerPoints).
 */
export async function reverseSalePoints(
  tx: Prisma.TransactionClient,
  args: {
    customerId: string | null;
    paymentMethod: string;
    grandTotal: number;
    /** Poin tercatat saat penjualan dibuat (Sale.pointsEarned). */
    pointsEarned?: number | null;
  }
): Promise<void> {
  if (!args.customerId) return;
  const customer = await tx.customer.findUnique({
    where: { id: args.customerId },
    select: { type: true },
  });
  if (!customer) return;
  let pointsEarned = args.pointsEarned ?? 0;
  if (pointsEarned <= 0) {
    // Fallback penjualan lama: hitung ulang (perilaku lama).
    const setting = await tx.storeSetting.findFirst({
      select: { pointsEnabled: true, pointsRupiahPerPoint: true },
    });
    const pointsEnabled = setting?.pointsEnabled ?? true;
    const rate = setting?.pointsRupiahPerPoint ?? 10000;
    // Rumus & syarat murni diuji di src/lib/pure/points.test.ts.
    pointsEarned = pointsEarnedForSale({
      paymentMethod: args.paymentMethod,
      customerType: customer.type,
      grandTotal: args.grandTotal,
      pointsEnabled,
      rate,
    });
  }
  if (pointsEarned <= 0) return;
  await adjustCustomerPoints(tx, args.customerId, -pointsEarned);
}

/**
 * Round 2 P5 (a) — terapkan selisih poin ke customer, dijepit di 0.
 * delta > 0: tambah poin; delta < 0: kurangi poin (kalau sisa poin
 * customer lebih kecil dari yang harus dikurangi — mis. sebagian sudah
 * dipakai — habiskan sisanya; poin tidak boleh negatif).
 */
export async function adjustCustomerPoints(
  tx: Prisma.TransactionClient,
  customerId: string | null,
  delta: number
): Promise<void> {
  if (!customerId || delta === 0) return;
  if (delta > 0) {
    await tx.customer.update({
      where: { id: customerId },
      data: { points: { increment: delta } },
    });
    return;
  }
  const take = -delta;
  const deducted = await tx.customer.updateMany({
    where: { id: customerId, points: { gte: take } },
    data: { points: { decrement: take } },
  });
  if (deducted.count === 0) {
    await tx.customer.update({
      where: { id: customerId },
      data: { points: 0 },
    });
  }
}

/**
 * FIX AUDIT (7 Des 2026, WEB-LOG-06) — sesuaikan kas saat penjualan
 * diedit.
 * Jumlah kas dari penjualan itu sendiri (bukan cicilan — cicilan punya
 * baris kas sendiri sejak WEB-LOG-01): non-CREDIT = grandTotal baru;
 * CREDIT = bagian yang dibayar di kasir (effectivePaid − cicilan
 * yang sudah dibayar via DebtPayment; FIX AUDIT 9 Des 2026 LOG-202 —
 * dulu memakai effectivePaid − preservedPaid, padahal preservedPaid
 * SUDAH termasuk uang muka kasir, jadi edit sesudah ada cicilan
 * menghapus baris kas kasir).
 * Round 2 P5 (c): baris kas asli dicari lewat `saleId` dulu; hanya
 * bila tidak ketemu (baris lama, sebelum kolom saleId ada) fallback ke
 * deskripsi "Penjualan <invoice>" + log peringatan. Jumlahnya DIUBAH
 * ke nilai baru, bukan ditambah baris penyesuai — supaya pembatalan
 * sesudah edit tetap membalik jumlah yang benar via reverseCashIn.
 * Bila belum ada baris dan nilainya > 0, dibuat; bila nilainya 0,
 * baris lama dihapus (tidak ada lagi uang tunai dari penjualan ini).
 */
export async function adjustSaleCashMovement(
  tx: Prisma.TransactionClient,
  args: { invoiceNumber: string; newCashInAmount: number; userId: string; saleId?: string | null }
): Promise<void> {
  let original = null;
  if (args.saleId) {
    original = await tx.cashMovement.findFirst({
      where: { saleId: args.saleId, type: "IN" },
    });
  }
  if (!original) {
    original = await tx.cashMovement.findFirst({
      where: { description: `Penjualan ${args.invoiceNumber}`, type: "IN" },
    });
    if (original && args.saleId) {
      console.warn(
        `[CASH_REF_FALLBACK] adjustSaleCashMovement: baris kas ${original.id} (${args.invoiceNumber}) ditemukan via description — saleId belum terisi (baris lama).`
      );
    }
  }
  if (args.newCashInAmount <= 0) {
    if (original) {
      await tx.cashMovement.delete({ where: { id: original.id } });
    }
    return;
  }
  if (original) {
    if (Number(original.amount) !== args.newCashInAmount) {
      await tx.cashMovement.update({
        where: { id: original.id },
        data: { amount: args.newCashInAmount },
      });
    }
    return;
  }
  await tx.cashMovement.create({
    data: {
      type: "IN",
      amount: args.newCashInAmount,
      description: `Penjualan ${args.invoiceNumber}`,
      category: "Penjualan",
      userId: args.userId,
      saleId: args.saleId ?? null,
    },
  });
}

/**
 * FIX AUDIT (9 Des 2026, LOG-204) — sesuaikan kas keluar dari pembayaran
 * awal PO (cermin adjustSaleCashMovement untuk penjualan). Dulu DP/lunas
 * di muka saat buat/edit PO TIDAK PERNAH mencatat CashMovement, jadi saldo
 * kas overstated sebesar uang muka. Dipanggil DI DALAM transaksi yang
 * sama dengan create/update purchase, supaya kas & utang supplier selalu
 * konsisten (gagal satu = gagal semua).
 * CashMovement tidak punya kolom purchaseId, jadi baris dicari lewat
 * deskripsi `Pembayaran awal PO ${poNumber}`. Jumlahnya DIUBAH ke nilai
 * baru, bukan ditambah baris penyesuai. Bila belum ada baris dan nilainya
 * > 0, dibuat; bila nilainya 0, baris lama dihapus.
 */
export async function adjustPurchaseCashMovement(
  tx: Prisma.TransactionClient,
  args: { poNumber: string; newCashOutAmount: number; userId: string }
): Promise<void> {
  const description = `Pembayaran awal PO ${args.poNumber}`;
  const original = await tx.cashMovement.findFirst({
    where: { description, type: "OUT" },
  });
  if (args.newCashOutAmount <= 0) {
    if (original) {
      await tx.cashMovement.delete({ where: { id: original.id } });
    }
    return;
  }
  if (original) {
    if (Number(original.amount) !== args.newCashOutAmount) {
      await tx.cashMovement.update({
        where: { id: original.id },
        data: { amount: args.newCashOutAmount },
      });
    }
    return;
  }
  await tx.cashMovement.create({
    data: {
      type: "OUT",
      amount: args.newCashOutAmount,
      description,
      category: "Pembelian",
      userId: args.userId,
    },
  });
}
/**
 * Round 2 P5 (c) — balik kas masuk penjualan via `saleId` dulu;
 * fallback ke deskripsi "Penjualan <invoice>" hanya untuk baris lama
 * (belum terisi saleId) + log peringatan. Baris OUT pembatalan ikut
 * menyimpan saleId, supaya pembatalan kedua kalinya terdeteksi via
 * saleId juga (bukan hanya via description).
 */
export async function reverseCashIn(
  tx: Prisma.TransactionClient,
  args: { invoiceNumber: string; userId: string; saleId?: string | null }
): Promise<void> {
  let original = null;
  if (args.saleId) {
    original = await tx.cashMovement.findFirst({
      where: { saleId: args.saleId, type: "IN" },
    });
  }
  if (!original) {
    original = await tx.cashMovement.findFirst({
      where: { description: `Penjualan ${args.invoiceNumber}`, type: "IN" },
    });
    if (original && args.saleId) {
      console.warn(
        `[CASH_REF_FALLBACK] reverseCashIn: baris kas ${original.id} (${args.invoiceNumber}) ditemukan via description — saleId belum terisi (baris lama).`
      );
    }
  }
  if (!original) return;
  let already = null;
  if (args.saleId) {
    already = await tx.cashMovement.findFirst({
      where: { saleId: args.saleId, type: "OUT" },
    });
  }
  if (!already) {
    already = await tx.cashMovement.findFirst({
      where: { description: `Pembatalan ${args.invoiceNumber}`, type: "OUT" },
    });
  }
  if (already) return;
  await tx.cashMovement.create({
    data: {
      type: "OUT",
      amount: original.amount,
      description: `Pembatalan ${args.invoiceNumber}`,
      category: "Penjualan",
      userId: args.userId,
      saleId: args.saleId ?? null,
    },
  });
}

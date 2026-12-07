import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";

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

export type CheckoutUnit = {
  id: string;
  unitId: string;
  conversionValue: number;
  sellPrice: number;
  isPrimary: boolean;
};

export type CheckoutProduct = {
  id: string;
  name: string;
  code: string;
  currentStock: number;
  productUnits: CheckoutUnit[];
};

/** Jumlah dalam satuan utama, atau null kalau hasilnya pecahan. */
export function toPrimaryQuantity(quantity: number, conversionValue: number): number | null {
  const conv = Number(conversionValue) || 1;
  if (quantity % conv !== 0) return null;
  return quantity / conv;
}

export function primaryQuantityOrThrow(args: {
  quantity: number;
  conversionValue: number;
  productName: string;
  unitName: string;
}): number {
  const result = toPrimaryQuantity(args.quantity, args.conversionValue);
  if (result === null) {
    const conv = Number(args.conversionValue) || 1;
    throw new Error(
      `Jumlah ${args.quantity} ${args.unitName} untuk ${args.productName} = ${
        args.quantity / conv
      } satuan utama — stok dihitung per satuan utama dan tidak bisa pecahan. Jual dalam kelipatan ${conv} ${args.unitName} (= 1 satuan utama).`
    );
  }
  return result;
}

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
    })),
  }));
}

export async function loadUnitNames(): Promise<Map<string, string>> {
  const units = await prisma.unit.findMany({ select: { id: true, name: true } });
  return new Map(units.map((u) => [u.id, u.name]));
}

export type PreparedCheckoutItem = {
  productId: string;
  unitId: string;
  productUnitId: string;
  quantity: number;
  qtyPrimary: number;
  unitPrice: number;
  discount: number;
  subtotal: number;
};

/**
 * Validasi & hitung ulang item checkout dari harga master (M-1, M-8, M-30):
 * - productUnitId harus milik produk itu sendiri (tidak bisa pakai satuan produk lain)
 * - harga diambil dari master (sellPrice), BUKAN dari HP/klien
 * - diskon per item dibatasi maksimal = harga kotor item (tidak boleh negatif)
 * - jumlah dikonversi ke satuan utama (dibagi, harus bulat)
 */
export function prepareCheckoutItems(
  items: Array<{ productId: string; productUnitId: string; quantity: number; discount?: number }>,
  products: CheckoutProduct[],
  unitNames: Map<string, string>
): { lines: PreparedCheckoutItem[]; qtyPrimaryByProduct: Map<string, number>; totalAmount: number } {
  const productMap = new Map(products.map((p) => [p.id, p]));
  const lines: PreparedCheckoutItem[] = [];
  const qtyPrimaryByProduct = new Map<string, number>();
  let totalAmount = 0;

  for (const item of items) {
    const product = productMap.get(item.productId);
    if (!product) throw new Error(`Produk tidak ditemukan: ${item.productId}`);
    const pu = product.productUnits.find((u) => u.id === item.productUnitId);
    if (!pu) {
      throw new Error(`Satuan tidak valid untuk produk ${product.name}. Pilih satuan dari daftar produk tersebut.`);
    }
    const unitName = unitNames.get(pu.unitId) || "satuan";
    const qtyPrimary = primaryQuantityOrThrow({
      quantity: item.quantity,
      conversionValue: pu.conversionValue,
      productName: product.name,
      unitName,
    });
    const unitPrice = Number(pu.sellPrice ?? 0);
    const gross = unitPrice * item.quantity;
    const discount = Math.min(Math.max(item.discount ?? 0, 0), gross);
    const subtotal = gross - discount;
    lines.push({
      productId: item.productId,
      unitId: pu.unitId,
      productUnitId: item.productUnitId,
      quantity: item.quantity,
      qtyPrimary,
      unitPrice,
      discount,
      subtotal,
    });
    qtyPrimaryByProduct.set(item.productId, (qtyPrimaryByProduct.get(item.productId) ?? 0) + qtyPrimary);
    totalAmount += subtotal;
  }

  return { lines, qtyPrimaryByProduct, totalAmount };
}

/** Hitung grand total dari total item (diskon total & pajak dibatasi supaya tidak negatif). */
// BUG #23 (batch 1b): diskon & pajak dibulatkan SEKALI ke rupiah bulat
// (Math.round — sama seperti pembulatan formatCurrency di tampilan) sebelum
// dipakai menghitung grand total. Tanpa ini, diskon persen dari klien
// (cth. 5% x Rp2.550 = Rp127,50) tersimpan pecahan dan tampil beda Rp1
// dari total. Ini pengaman server-side untuk POS (createPosTransaction)
// maupun penjualan manual (createSale/updateSale): nilai yang tersimpan
// selalu rupiah bulat dan total = subtotal - diskon + pajak.
export function computeGrandTotal(totalAmount: number, discount: number, tax: number): { discount: number; tax: number; grandTotal: number } {
  const safeDiscount = Math.round(Math.min(Math.max(discount, 0), totalAmount));
  const safeTax = Math.round(Math.max(tax, 0));
  return { discount: safeDiscount, tax: safeTax, grandTotal: Math.round(totalAmount - safeDiscount + safeTax) };
}

/**
 * Validasi pembayaran (B-3): dipakai POS & penjualan manual.
 * - CREDIT untuk pelanggan UMUM ditolak (hutang tanpa identitas tidak tertagih)
 * - Non-CREDIT (tunai/transfer/QRIS/kartu) harus lunas (paid >= grandTotal)
 * - CREDIT tidak boleh bayar lebih (paid > grandTotal = sisa hutang negatif)
 */
export function validatePaymentAndChange(args: {
  paymentMethod: string;
  customerType?: string | null;
  grandTotal: number;
  paidAmount: number;
}): { changeAmount: number } {
  if (args.paymentMethod === "CREDIT" && args.customerType === "UMUM") {
    throw new Error("Pembayaran CREDIT tidak tersedia untuk Pelanggan Umum. Pilih pelanggan terdaftar atau bayar tunai.");
  }
  if (args.paymentMethod !== "CREDIT" && args.paidAmount < args.grandTotal) {
    throw new Error("Jumlah bayar kurang dari total. Untuk tunai/transfer/QRIS/kartu, pembayaran harus lunas.");
  }
  if (args.paymentMethod === "CREDIT" && args.paidAmount > args.grandTotal) {
    throw new Error("Jumlah bayar melebihi total. Kelebihan bayar tidak bisa dicatat sebagai hutang negatif.");
  }
  return { changeAmount: args.paymentMethod === "CREDIT" ? 0 : args.paidAmount - args.grandTotal };
}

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
 *   yang tidak ada di sale, atau qty-nya melebihi qty sale produk itu.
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
  for (const [productId, need] of doQty.entries()) {
    const sold = saleQty.get(productId);
    if (!sold) {
      throw new Error(
        `Item surat jalan "${need.name}" tidak ada di penjualan ini. Surat jalan hanya boleh berisi barang yang ada di penjualan.`
      );
    }
    if (need.qtyPrimary > sold.qtyPrimary) {
      throw new Error(
        `Jumlah "${need.name}" di surat jalan (${need.qtyPrimary} satuan utama) melebihi penjualan (${sold.qtyPrimary} satuan utama).`
      );
    }
  }
}

export async function subtractSaleQuantities(
  db: Prisma.TransactionClient | typeof prisma,
  saleId: string,
  needByProduct: Map<string, { qtyPrimary: number; name: string }>
): Promise<void> {
  const saleQty = await aggregateSalePrimaryByProduct(db, saleId);
  for (const [productId, need] of needByProduct.entries()) {
    const diff = need.qtyPrimary - (saleQty.get(productId)?.qtyPrimary ?? 0);
    if (diff <= 0) needByProduct.delete(productId);
    else need.qtyPrimary = diff;
  }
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
  args: { amount: number; description: string; userId: string }
): Promise<void> {
  if (args.amount <= 0) return;
  await tx.cashMovement.create({
    data: {
      type: "IN",
      amount: args.amount,
      description: args.description,
      category: "Penjualan",
      userId: args.userId,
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
  if (args.amount <= 0) return;
  const isCustomer = args.kind === "customer";
  const baseCategory = isCustomer
    ? "Pelunasan Piutang"
    : "Pembayaran Utang Supplier";
  const category =
    args.paymentMethod === "CASH"
      ? baseCategory
      : `${baseCategory} (${args.paymentMethod})`;
  await tx.cashMovement.create({
    data: {
      type: isCustomer ? "IN" : "OUT",
      amount: args.amount,
      description: isCustomer
        ? `Pelunasan piutang ${args.debtNumber} (${args.paymentNumber})`
        : `Pembayaran utang supplier ${args.debtNumber} (${args.paymentNumber})`,
      category,
      userId: args.userId,
    },
  });
}

/**
 * FIX AUDIT (7 Des 2026, WEB-LOG-05) — kembalikan poin loyalitas saat
 * penjualan dibatalkan.
 * Poin hanya pernah didapat bila SEMUA syarat create terpenuhi (cermin
 * createSale / POS / bot sales): pembayaran BUKAN CREDIT, customer BUKAN
 * UMUM, grandTotal > 0, poin aktif, rate > 0. Jumlahnya dihitung ulang
 * dengan rumus yang sama (floor(grandTotal / rate)) — poin TIDAK PERNAH
 * disimpan per-sale, jadi dipakai rate SAAT INI; kalau admin mengubah
 * rate antara create dan cancel, selisihnya ikut rate baru (catatan ini
 * juga berlaku untuk seluruh riwayat poin lama).
 * Pengurangan dijepit di 0: kalau sisa poin customer sudah lebih kecil
 * dari yang didapat (mis. sebagian sudah dipakai), habiskan saja
 * sisanya — poin tidak boleh negatif.
 */
export async function reverseSalePoints(
  tx: Prisma.TransactionClient,
  args: { customerId: string | null; paymentMethod: string; grandTotal: number }
): Promise<void> {
  if (!args.customerId) return;
  if (args.paymentMethod === "CREDIT") return;
  if (args.grandTotal <= 0) return;
  const customer = await tx.customer.findUnique({
    where: { id: args.customerId },
    select: { type: true },
  });
  if (!customer || customer.type === "UMUM") return;
  const setting = await tx.storeSetting.findFirst({
    select: { pointsEnabled: true, pointsRupiahPerPoint: true },
  });
  const pointsEnabled = setting?.pointsEnabled ?? true;
  const rate = setting?.pointsRupiahPerPoint ?? 10000;
  if (!pointsEnabled || rate <= 0) return;
  const pointsEarned = Math.floor(args.grandTotal / rate);
  if (pointsEarned <= 0) return;
  const deducted = await tx.customer.updateMany({
    where: { id: args.customerId, points: { gte: pointsEarned } },
    data: { points: { decrement: pointsEarned } },
  });
  if (deducted.count === 0) {
    await tx.customer.update({
      where: { id: args.customerId },
      data: { points: 0 },
    });
  }
}

/**
 * FIX AUDIT (7 Des 2026, WEB-LOG-06) — sesuaikan kas saat penjualan
 * diedit.
 * Jumlah kas dari penjualan itu sendiri (bukan cicilan — cicilan punya
 * baris kas sendiri sejak WEB-LOG-01): non-CREDIT = grandTotal baru;
 * CREDIT = bagian yang dibayar di kasir (effectivePaid − preservedPaid).
 * Baris kas asli dicari lewat deskripsi "Penjualan <invoice>" (pola
 * yang sama dipakai reverseCashIn): jumlahnya DIUBAH ke nilai baru,
 * bukan ditambah baris penyesuai — supaya pembatalan sesudah edit tetap
 * membalik jumlah yang benar via reverseCashIn. Bila belum ada baris
 * dan nilainya > 0, dibuat; bila nilainya 0, baris lama dihapus (tidak
 * ada lagi uang tunai dari penjualan ini).
 */
export async function adjustSaleCashMovement(
  tx: Prisma.TransactionClient,
  args: { invoiceNumber: string; newCashInAmount: number; userId: string }
): Promise<void> {
  const original = await tx.cashMovement.findFirst({
    where: { description: `Penjualan ${args.invoiceNumber}`, type: "IN" },
  });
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
    },
  });
}
export async function reverseCashIn(
  tx: Prisma.TransactionClient,
  args: { invoiceNumber: string; userId: string }
): Promise<void> {
  const original = await tx.cashMovement.findFirst({
    where: { description: `Penjualan ${args.invoiceNumber}`, type: "IN" },
  });
  if (!original) return;
  const already = await tx.cashMovement.findFirst({
    where: { description: `Pembatalan ${args.invoiceNumber}`, type: "OUT" },
  });
  if (already) return;
  await tx.cashMovement.create({
    data: {
      type: "OUT",
      amount: original.amount,
      description: `Pembatalan ${args.invoiceNumber}`,
      category: "Penjualan",
      userId: args.userId,
    },
  });
}

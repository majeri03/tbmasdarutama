/**
 * Logika checkout MURNI (round 2, P1) — tanpa import Prisma/NextAuth.
 *
 * Dipindahkan dari `src/lib/utils/stock-units.ts` tanpa perubahan
 * perilaku, supaya bisa diuji Vitest tanpa Prisma client yang
 * ter-generate. `stock-units.ts` mengimpor ulang & mengekspor ulang
 * semuanya dari sini, jadi pemanggil lama tidak berubah.
 *
 * Aturan satuan (dari header stock-units.ts):
 * - Stok disimpan dalam SATUAN UTAMA; conversionValue = jumlah satuan
 *   itu per 1 satuan utama (Kg = 50 untuk Semen 1 Sak).
 * - Jumlah dalam satuan utama = quantity / conversionValue (DIBAGI),
 *   harus bulat — kalau pecahan, transaksi DITOLAK.
 */

export type CheckoutUnit = {
  id: string;
  unitId: string;
  conversionValue: number;
  sellPrice: number;
  /** Harga beli satuan itu (opsional — diisi loadCheckoutProducts). */
  buyPrice?: number;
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
export function toPrimaryQuantity(
  quantity: number,
  conversionValue: number
): number | null {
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

export type PreparedCheckoutItem = {
  productId: string;
  unitId: string;
  productUnitId: string;
  quantity: number;
  qtyPrimary: number;
  unitPrice: number;
  discount: number;
  subtotal: number;
  /**
   * Snapshot HPP per satuan jual (LOG-103): harga beli primer saat
   * transaksi dibuat, dibagi conversionValue satuan jual (Kg = 50/Sak
   * -> HPP per Kg = beli/Sak / 50). Disimpan ke SaleItem.buyPrice.
   */
  buyPrice: number;
};

/**
 * Validasi & hitung ulang item checkout dari harga master (M-1, M-8, M-30):
 * - productUnitId harus milik produk itu sendiri
 * - harga diambil dari master (sellPrice), BUKAN dari HP/klien
 * - diskon per item dibatasi maksimal = harga kotor item (tidak boleh negatif)
 * - jumlah dikonversi ke satuan utama (dibagi, harus bulat)
 */
export function prepareCheckoutItems(
  items: Array<{
    productId: string;
    productUnitId: string;
    quantity: number;
    discount?: number;
  }>,
  products: CheckoutProduct[],
  unitNames: Map<string, string>
): {
  lines: PreparedCheckoutItem[];
  qtyPrimaryByProduct: Map<string, number>;
  totalAmount: number;
} {
  const productMap = new Map(products.map((p) => [p.id, p]));
  const lines: PreparedCheckoutItem[] = [];
  const qtyPrimaryByProduct = new Map<string, number>();
  let totalAmount = 0;

  for (const item of items) {
    const product = productMap.get(item.productId);
    if (!product) throw new Error(`Produk tidak ditemukan: ${item.productId}`);
    const pu = product.productUnits.find((u) => u.id === item.productUnitId);
    if (!pu) {
      throw new Error(
        `Satuan tidak valid untuk produk ${product.name}. Pilih satuan dari daftar produk tersebut.`
      );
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
    // FIX AUDIT (9 Des 2026, LOG-103): snapshot HPP per satuan jual.
    // Harga beli primer / conversionValue — SAMA arahnya dengan HPP
    // (calcItemCogs) dan konversi stok (DIBAGI, bukan dikali).
    const primaryUnit = product.productUnits.find((u) => u.isPrimary);
    const primaryBuy = Number(primaryUnit?.buyPrice ?? pu.buyPrice ?? 0);
    const buyPrice =
      primaryUnit && primaryUnit.id !== pu.id
        ? primaryBuy / (Number(pu.conversionValue) || 1)
        : Number(pu.buyPrice ?? primaryBuy);
    // FIX AUDIT (9 Des 2026, LOG-114): bulatkan subtotal per baris ke
    // rupiah bulat — perkalian float (mis. harga bersen) bisa membuat
    // Σ subtotal tersimpan selisih Rp0,01 dari totalAmount; grandTotal
    // sudah dibulatkan di computeGrandTotal.
    const subtotal = Math.round(gross - discount);
    lines.push({
      productId: item.productId,
      unitId: pu.unitId,
      productUnitId: item.productUnitId,
      quantity: item.quantity,
      qtyPrimary,
      unitPrice,
      discount,
      subtotal,
      buyPrice,
    });
    qtyPrimaryByProduct.set(
      item.productId,
      (qtyPrimaryByProduct.get(item.productId) ?? 0) + qtyPrimary
    );
    totalAmount += subtotal;
  }

  return { lines, qtyPrimaryByProduct, totalAmount: Math.round(totalAmount) };
}

/**
 * Hitung grand total dari total item (diskon total & pajak dibatasi
 * supaya tidak negatif). Diskon & pajak dibulatkan SEKALI ke rupiah
 * bulat (Math.round) sebelum dipakai menghitung grand total.
 *
 * totalAmount di sini sudah bersih diskon per item (lihat
 * prepareCheckoutItems), jadi `discount` hanya boleh berisi diskon di
 * luar item (diskon customer + diskon tambahan). Mengirim diskon item
 * lagi ke sini mengurangkannya dua kali.
 */
export function computeGrandTotal(
  totalAmount: number,
  discount: number,
  tax: number
): { discount: number; tax: number; grandTotal: number } {
  const safeDiscount = Math.round(Math.min(Math.max(discount, 0), totalAmount));
  const safeTax = Math.round(Math.max(tax, 0));
  return {
    discount: safeDiscount,
    tax: safeTax,
    grandTotal: Math.round(totalAmount - safeDiscount + safeTax),
  };
}

/**
 * Validasi pembayaran (B-3): dipakai POS & penjualan manual.
 * - CREDIT untuk pelanggan UMUM ditolak
 * - Non-CREDIT harus lunas (paid >= grandTotal)
 * - CREDIT tidak boleh bayar lebih (paid > grandTotal)
 */
export function validatePaymentAndChange(args: {
  paymentMethod: string;
  customerType?: string | null;
  grandTotal: number;
  paidAmount: number;
}): { changeAmount: number } {
  if (args.paymentMethod === "CREDIT" && args.customerType === "UMUM") {
    throw new Error(
      "Pembayaran CREDIT tidak tersedia untuk Pelanggan Umum. Pilih pelanggan terdaftar atau bayar tunai."
    );
  }
  if (args.paymentMethod !== "CREDIT" && args.paidAmount < args.grandTotal) {
    throw new Error(
      "Jumlah bayar kurang dari total. Untuk tunai/transfer/QRIS/kartu, pembayaran harus lunas."
    );
  }
  if (args.paymentMethod === "CREDIT" && args.paidAmount > args.grandTotal) {
    throw new Error(
      "Jumlah bayar melebihi total. Kelebihan bayar tidak bisa dicatat sebagai hutang negatif."
    );
  }
  return {
    changeAmount:
      args.paymentMethod === "CREDIT" ? 0 : args.paidAmount - args.grandTotal,
  };
}

/**
 * Terapkan snapshot harga jual + HPP lama pada hasil prepareCheckoutItems
 * saat EDIT penjualan (20 Des 2026).
 *
 * prepareCheckoutItems selalu mengambil harga master SAAT INI, jadi edit
 * catatan saja sesudah harga master naik diam-diam mengubah total dan
 * HPP invoice lama. Baris yang produk+satuannya sama dengan baris lama
 * mempertahankan unitPrice dan buyPrice lama (qty/diskon baru tetap
 * dipakai); baris yang benar-benar baru memakai harga master saat edit.
 */
export function applySaleEditSnapshots(
  prepared: {
    lines: PreparedCheckoutItem[];
    qtyPrimaryByProduct: Map<string, number>;
    totalAmount: number;
  },
  oldItems: Array<{
    productId: string;
    unitId: string;
    unitPrice: number;
    buyPrice: number;
  }>
): {
  lines: PreparedCheckoutItem[];
  qtyPrimaryByProduct: Map<string, number>;
  totalAmount: number;
} {
  const pool = new Map<string, Array<{ unitPrice: number; buyPrice: number }>>();
  for (const old of oldItems) {
    const key = `${old.productId}|${old.unitId}`;
    const list = pool.get(key) ?? [];
    list.push({ unitPrice: Number(old.unitPrice), buyPrice: Number(old.buyPrice) });
    pool.set(key, list);
  }

  let totalAmount = 0;
  const lines = prepared.lines.map((line) => {
    const snapshot = pool.get(`${line.productId}|${line.unitId}`)?.shift();
    if (!snapshot) {
      totalAmount += line.subtotal;
      return line;
    }
    const gross = snapshot.unitPrice * line.quantity;
    const discount = Math.min(Math.max(line.discount, 0), gross);
    const subtotal = Math.round(gross - discount);
    totalAmount += subtotal;
    return {
      ...line,
      unitPrice: snapshot.unitPrice,
      buyPrice: snapshot.buyPrice,
      discount,
      subtotal,
    };
  });

  return {
    lines,
    qtyPrimaryByProduct: prepared.qtyPrimaryByProduct,
    totalAmount: Math.round(totalAmount),
  };
}

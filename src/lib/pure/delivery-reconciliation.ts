/**
 * Rekonsiliasi DO-vs-sale MURNI atas Map (round 2, P1).
 * Bagian yang butuh DB (agregasi satuan utama) tetap di
 * `src/lib/utils/stock-units.ts`; perbandingan & pengurangan di
 * sini murni atas Map supaya bisa diuji tanpa Prisma.
 */

export type QtyByProduct = Map<string, { qtyPrimary: number; name: string }>;

/** Item penjualan yang menjadi sumber item surat jalan. */
export type SaleItemForDelivery = {
  productId: string;
  unitId: string;
  quantity: number;
};

/** Item surat jalan turunan item penjualan (notes selalu null). */
export type DeliveryItemFromSale = {
  productId: string;
  unitId: string;
  quantity: number;
  notes: null;
};

/**
 * Turunkan item surat jalan LANGSUNG dari item penjualan (12 Des 2026,
 * bug DO hanya 1 item): isi DO terikat sale ditentukan server dari
 * saleItems, bukan payload klien — payload yang terpotong/parsial
 * (klien APK/bot, atau kasir menghapus baris) tidak lagi bisa membuat
 * DO parsial yang mengunci sisa barang selamanya (DeliveryOrder.saleId
 * @unique, satu sale hanya boleh punya satu DO). Urutan baris dan
 * baris duplikat dipertahankan apa adanya: produk yang sama dengan
 * satuan berbeda tetap menjadi baris terpisah, persis seperti di sale.
 */
export function deliveryItemsFromSaleItems(
  saleItems: SaleItemForDelivery[]
): DeliveryItemFromSale[] {
  return saleItems.map((item) => ({
    productId: item.productId,
    unitId: item.unitId,
    quantity: Number(item.quantity),
    notes: null,
  }));
}

/**
 * Tolak pembuatan DO bila ada produk yang tidak ada di sale, qty-nya
 * melebihi qty sale produk itu, ATAU DO tidak memuat SELURUH barang
 * sale (cek kelengkapan, 12 Des 2026 — dulu subset lolos sehingga DO
 * parsial mengunci sisa barang selamanya karena saleId @unique).
 * Setiap produk sale harus ada di DO dengan qty satuan utama yang
 * sama (epsilon 1e-9 untuk float hasil konversi satuan).
 */
export function validateDeliveryMaps(
  saleQty: QtyByProduct,
  doQty: QtyByProduct
): void {
  const EPSILON = 1e-9;
  for (const [productId, need] of doQty.entries()) {
    const sold = saleQty.get(productId);
    if (!sold) {
      throw new Error(
        `Item surat jalan "${need.name}" tidak ada di penjualan ini. Surat jalan hanya boleh berisi barang yang ada di penjualan.`
      );
    }
    if (need.qtyPrimary > sold.qtyPrimary + EPSILON) {
      throw new Error(
        `Jumlah "${need.name}" di surat jalan (${need.qtyPrimary} satuan utama) melebihi penjualan (${sold.qtyPrimary} satuan utama).`
      );
    }
  }
  for (const [productId, sold] of saleQty.entries()) {
    const inDo = doQty.get(productId);
    if (!inDo || inDo.qtyPrimary < sold.qtyPrimary - EPSILON) {
      throw new Error(
        `Surat jalan belum memuat seluruh barang penjualan: "${sold.name}" di surat jalan (${inDo?.qtyPrimary ?? 0} satuan utama) kurang dari penjualan (${sold.qtyPrimary} satuan utama). Surat jalan dari penjualan harus memuat semua item penjualan.`
      );
    }
  }
}

/**
 * Kurangi kebutuhan stok DO dengan qty sale (per produk, satuan
 * utama); selisih <= 0 dihapus dari map, jadi DELIVERED hanya
 * memotong selisihnya. Mengubah `needByProduct` di tempat, sama
 * seperti `subtractSaleQuantities` lama. Mengembalikan map yang
 * sama (untuk kemudahan pemakaian di test).
 */
export function subtractSaleQuantitiesPure(
  needByProduct: QtyByProduct,
  saleQty: QtyByProduct
): QtyByProduct {
  for (const [productId, need] of needByProduct.entries()) {
    const diff = need.qtyPrimary - (saleQty.get(productId)?.qtyPrimary ?? 0);
    if (diff <= 0) needByProduct.delete(productId);
    else need.qtyPrimary = diff;
  }
  return needByProduct;
}

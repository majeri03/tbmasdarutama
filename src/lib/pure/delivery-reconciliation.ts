/**
 * Rekonsiliasi DO-vs-sale MURNI atas Map (round 2, P1).
 * Bagian yang butuh DB (agregasi satuan utama) tetap di
 * `src/lib/utils/stock-units.ts`; perbandingan & pengurangan di
 * sini murni atas Map supaya bisa diuji tanpa Prisma.
 */

export type QtyByProduct = Map<string, { qtyPrimary: number; name: string }>;

/**
 * Tolak pembuatan DO bila ada produk yang tidak ada di sale, atau
 * qty-nya melebihi qty sale produk itu. Pesan error sama persis
 * dengan `validateDeliveryItemsAgainstSale` lama.
 */
export function validateDeliveryMaps(
  saleQty: QtyByProduct,
  doQty: QtyByProduct
): void {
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

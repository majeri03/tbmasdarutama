/**
 * Penjaga DO manual + deteksi potong-stok penjualan (murni, tanpa I/O).
 *
 * DO manual (tanpa saleId) selalu membuat auto-invoice CREDIT + piutang
 * 30 hari. Karena itu:
 * - Pelanggan UMUM ditolak: piutang tanpa identitas tidak tertagih.
 *   Pelanggan umum harus bayar tunai dulu lewat penjualan, lalu DO
 *   dibuat dari penjualan itu.
 * - Produk nonaktif / sudah dihapus (soft-delete) ditolak: barang yang
 *   sudah dimatikan dari katalog tidak boleh keluar lewat surat jalan
 *   baru. DO yang terikat penjualan lama TIDAK melewati penjaga ini —
 *   barangnya sudah terjual sebelum produk dimatikan.
 */
export function manualDeliveryOrderRejection(args: {
  customerType: string | null | undefined;
  products: Array<{
    name: string;
    isActive: boolean;
    deletedAt: Date | string | null | undefined;
  }>;
}): string | null {
  if (args.customerType === "UMUM") {
    return "Surat jalan manual tidak bisa untuk pelanggan UMUM karena otomatis menjadi piutang (kredit). Pelanggan umum harus bayar tunai dulu: buat penjualan tunai, lalu buat surat jalan dari penjualan itu. Atau pilih pelanggan bernama.";
  }
  for (const product of args.products) {
    if (product.deletedAt) {
      return `Produk "${product.name}" sudah dihapus dan tidak bisa dibuatkan surat jalan manual.`;
    }
    if (!product.isActive) {
      return `Produk "${product.name}" sedang nonaktif dan tidak bisa dibuatkan surat jalan manual. Aktifkan dulu produknya bila memang masih dijual.`;
    }
  }
  return null;
}

/**
 * referenceType movement OUT yang membuktikan penjualan SUDAH memotong
 * stok saat dibuat. Hanya dua label ini yang ditulis server saat
 * penjualan dibuat (manual "Sale", POS "POS_SALE").
 *
 * Label lain dengan referenceId = saleId TIDAK membuktikan potongan
 * awal: "Sale Edit" hanya selisih edit, dan movement adjustment manual
 * dulu bisa diisi referenceId bebas oleh klien sehingga DO mengira
 * stok sudah dipotong padahal belum (barang terkirim tanpa potongan).
 */
export const SALE_DEDUCTION_REFERENCE_TYPES = ["Sale", "POS_SALE"] as const;

export function isSaleDeductionMovement(movement: {
  type: string;
  referenceType: string | null | undefined;
}): boolean {
  return (
    movement.type === "OUT" &&
    (SALE_DEDUCTION_REFERENCE_TYPES as readonly string[]).includes(
      movement.referenceType ?? ""
    )
  );
}

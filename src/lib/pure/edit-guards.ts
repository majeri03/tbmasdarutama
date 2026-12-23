/**
 * Penjaga edit PO/produk MURNI (20 Des 2026) — tanpa I/O, supaya aturan
 * edit yang menyentuh utang/kas/satuan bisa diuji Vitest tanpa Prisma.
 */

/**
 * Kas keluar "Pembayaran awal PO" sesudah edit PO.
 *
 * preservedPaid (total terbayar utang) = DP awal + semua cicilan, dan
 * tiap cicilan sudah punya baris kas sendiri. Baris kas awal hanya
 * boleh sebesar bagian yang BUKAN cicilan, kalau tidak kas keluar
 * tercatat dobel (PO Rp1jt, DP 200rb, cicilan 300rb -> edit apa pun
 * dulu membuat kas tercatat 800rb untuk uang nyata 500rb).
 */
export function purchaseInitialCashOutOnEdit(args: {
  preservedPaid: number;
  installmentsPaid: number;
}): number {
  return Math.max(0, args.preservedPaid - args.installmentsPaid);
}

/**
 * Keputusan ganti supplier saat edit PO yang sudah punya utang.
 * - Supplier tidak berubah: tidak ada yang perlu dilakukan.
 * - Berubah tapi belum ada pembayaran: utang ikut pindah supplier.
 * - Berubah dan sudah ada pembayaran: tolak — memindahkan utang akan
 *   membuat riwayat pembayaran seolah dibayar ke supplier baru.
 */
export function purchaseSupplierChangeDecision(args: {
  oldSupplierId: string;
  newSupplierId: string;
  preservedPaid: number;
}): "tetap" | "pindah-utang" | "tolak-sudah-bayar" {
  if (args.oldSupplierId === args.newSupplierId) return "tetap";
  if (args.preservedPaid > 0) return "tolak-sudah-bayar";
  return "pindah-utang";
}

/**
 * Harga satuan sesudah ganti satuan di form PO.
 * conversionValue = jumlah satuan itu per 1 satuan utama (Kg = 50).
 * Rp50.000/Sak (conv 1) -> Kg (conv 50) = 50.000 * 1 / 50 = Rp1.000/Kg.
 * Dibulatkan ke sen (Decimal(15,2)).
 */
export function convertUnitPrice(args: {
  unitPrice: number;
  fromConversionValue: number;
  toConversionValue: number;
}): number {
  const from = Number(args.fromConversionValue) || 1;
  const to = Number(args.toConversionValue) || 1;
  return Math.round(((args.unitPrice * from) / to) * 100) / 100;
}

export type ProductUnitShape = {
  unitId: string;
  conversionValue: number;
  isPrimary: boolean;
};

/**
 * Alasan edit satuan produk harus ditolak, atau null kalau aman.
 *
 * Stok tersimpan dalam satuan utama, jadi mengganti satuan utama saat
 * stok ada menafsir ulang angka stok tanpa konversi (10 Sak tiba-tiba
 * dibaca 10 satuan baru). Menghapus/mengubah konversi satuan yang
 * dipakai PO belum diterima atau DO belum terkirim membuat terima/
 * kirim mentok "satuan tidak ditemukan" atau mengonversi qty dokumen
 * lama dengan faktor baru.
 */
export function productUnitChangeBlocker(args: {
  oldUnits: ProductUnitShape[];
  newUnits: ProductUnitShape[];
  currentStock: number;
  /** unitId yang dipakai PO PENDING/PARTIAL produk ini. */
  pendingPurchaseUnitIds: string[];
  /** unitId yang dipakai DO PENDING/IN_TRANSIT produk ini. */
  pendingDeliveryUnitIds: string[];
}): string | null {
  const oldPrimary = args.oldUnits.find((u) => u.isPrimary);
  const newPrimary = args.newUnits.find((u) => u.isPrimary);
  const primaryChanged =
    (oldPrimary?.unitId ?? null) !== (newPrimary?.unitId ?? null);
  const pendingUnitIds = new Set([
    ...args.pendingPurchaseUnitIds,
    ...args.pendingDeliveryUnitIds,
  ]);

  if (primaryChanged && args.currentStock !== 0) {
    return `Satuan utama tidak bisa diganti karena stok masih ${args.currentStock} (dihitung dalam satuan utama lama). Habiskan atau sesuaikan stok sampai 0 dulu, baru ganti satuan utama.`;
  }
  if (primaryChanged && pendingUnitIds.size > 0) {
    return "Satuan utama tidak bisa diganti karena masih ada PO belum diterima atau surat jalan belum terkirim untuk produk ini. Selesaikan dokumen itu dulu.";
  }

  const newByUnitId = new Map(args.newUnits.map((u) => [u.unitId, u]));
  for (const oldUnit of args.oldUnits) {
    if (!pendingUnitIds.has(oldUnit.unitId)) continue;
    const next = newByUnitId.get(oldUnit.unitId);
    if (!next) {
      return "Satuan yang dipakai PO belum diterima atau surat jalan belum terkirim tidak bisa dihapus. Selesaikan dokumen itu dulu.";
    }
    if (Number(next.conversionValue) !== Number(oldUnit.conversionValue)) {
      return "Faktor konversi satuan yang dipakai PO belum diterima atau surat jalan belum terkirim tidak bisa diubah. Selesaikan dokumen itu dulu.";
    }
  }
  return null;
}

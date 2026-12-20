/**
 * Poin loyalitas MURNI (round 2, P1 + P5).
 * Aturan syarat (cermin createSale): poin hanya bila pembayaran
 * BUKAN CREDIT, customer BUKAN UMUM, grandTotal > 0, poin aktif,
 * rate > 0. Jumlah = floor(grandTotal / rate).
 */

/** Poin yang didapat satu penjualan, atau 0 bila tidak memenuhi syarat. */
export function pointsEarnedForSale(args: {
  paymentMethod: string;
  customerType?: string | null;
  grandTotal: number;
  pointsEnabled: boolean;
  rate: number;
}): number {
  if (args.paymentMethod === "CREDIT") return 0;
  if (args.customerType === "UMUM") return 0;
  if (args.grandTotal <= 0) return 0;
  if (!args.pointsEnabled || args.rate <= 0) return 0;
  return Math.floor(args.grandTotal / args.rate);
}

/**
 * Terapkan selisih poin ke saldo customer, dijepit di 0 (poin tidak
 * boleh negatif — kalau sisa poin sudah lebih kecil dari yang harus
 * dikurangi, habiskan saja sisanya).
 */
export function applyPointsDelta(
  currentPoints: number,
  delta: number
): number {
  return Math.max(0, currentPoints + delta);
}

/**
 * Poin yang masih harus diberikan saat penjualan kredit lunas.
 * Penjualan kredit tidak dapat poin saat dibuat; begitu piutangnya
 * lunas, customer berhak atas poin yang sama seperti penjualan tunai
 * sebesar grandTotal. Dikurangi poin yang sudah pernah diberikan
 * untuk penjualan ini supaya cicilan/pelunasan tidak menggandakan.
 */
export function pointsForSettledCreditSale(args: {
  customerType?: string | null;
  grandTotal: number;
  alreadyEarned: number;
  pointsEnabled: boolean;
  rate: number;
}): number {
  if (args.customerType === "UMUM") return 0;
  if (args.grandTotal <= 0) return 0;
  if (!args.pointsEnabled || args.rate <= 0) return 0;
  const entitled = Math.floor(args.grandTotal / args.rate);
  return Math.max(0, entitled - Math.max(0, args.alreadyEarned));
}

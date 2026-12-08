/**
 * Perhitungan penyesuaian stok MURNI (round 2, P1 + WEB-LOG-04).
 * Dipindahkan dari `createStockAdjustment` /
 * `deleteStockMovement` / bot `stock/adjust` tanpa perubahan
 * perilaku — hanya aritmetika + validasi. Implementasi atomik
 * (updateMany bersyarat + retry) tinggal di layer DB dan memakai
 * hasil fungsi-fungsi ini.
 */

export type StockMovementType = "IN" | "OUT" | "ADJUSTMENT" | "RETURN";

export type ComputedStockAdjustment = {
  /** Stok akhir yang diinginkan. */
  newStock: number;
  /** Tipe movement yang dicatat (ADJUSTMENT dipecah jadi IN/OUT). */
  movementType: StockMovementType;
  /** Qty movement yang dicatat (selisih absolut untuk ADJUSTMENT). */
  movementQty: number;
};

/**
 * Hitung stok akhir + movement untuk adjustment web
 * (`createStockAdjustment`). Aturan lama, dipertahankan:
 * - IN/RETURN: stok += quantity.
 * - OUT: stok -= quantity.
 * - ADJUSTMENT: quantity = stok akhir yang diinginkan (level absolut);
 *   delta 0 ditolak; movement dicatat sebagai IN/OUT sebesar |delta|.
 * - Stok akhir negatif selalu ditolak.
 */
export function computeStockAdjustment(args: {
  currentStock: number;
  type: StockMovementType;
  quantity: number;
}): ComputedStockAdjustment {
  const { currentStock, type, quantity } = args;
  let newStock = currentStock;
  let movementType: StockMovementType = type;
  let movementQty = quantity;

  if (type === "IN" || type === "RETURN") {
    newStock += quantity;
  } else if (type === "OUT") {
    newStock -= quantity;
  } else {
    // ADJUSTMENT: quantity = level absolut yang diinginkan.
    const delta = quantity - currentStock;
    if (delta === 0) {
      throw new Error(
        "Stock sudah sama dengan nilai adjustment, tidak ada perubahan"
      );
    }
    movementType = delta > 0 ? "IN" : "OUT";
    movementQty = Math.abs(delta);
    newStock = quantity;
  }

  if (newStock < 0) {
    throw new Error("Stock tidak mencukupi untuk adjustment ini");
  }
  return { newStock, movementType, movementQty };
}

/**
 * Hitung stok akhir untuk bot `stock/adjust`: quantity adalah DELTA
 * (boleh negatif, tidak boleh 0 — validasi 0 ada di route).
 * Stok akhir negatif hanya diizinkan bila ada alasan (aturan
 * WEB-SEC-05, keputusan pemilik — di sini hanya mekanikanya).
 */
export function computeBotAdjustment(args: {
  currentStock: number;
  delta: number;
  reason: string;
}): number {
  const newStock = args.currentStock + args.delta;
  if (newStock < 0 && !args.reason) {
    throw new Error("NEGATIVE_WITHOUT_REASON");
  }
  return newStock;
}

/**
 * Hitung stok akhir saat menghapus satu movement
 * (`deleteStockMovement`): IN/RETURN menambah stok saat dicatat,
 * jadi hapus = kurangi; OUT sebaliknya. Stok akhir negatif ditolak.
 */
export function computeDeleteReversal(args: {
  currentStock: number;
  movementType: StockMovementType;
  movementQty: number;
}): number {
  const delta =
    args.movementType === "IN" || args.movementType === "RETURN"
      ? -args.movementQty
      : args.movementQty;
  const newStock = args.currentStock + delta;
  if (newStock < 0) {
    throw new Error("Tidak dapat menghapus: stock akan menjadi negatif");
  }
  return newStock;
}

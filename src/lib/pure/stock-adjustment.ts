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
  /**
   * Opname yang hasilnya sesuai (selisih 0) tetap harus tercatat di
   * riwayat. Hanya jalur Stock Opname yang mengizinkan ini; adjustment
   * manual biasa tetap menolak delta 0.
   */
  allowZeroDelta?: boolean;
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
    if (delta === 0 && !args.allowZeroDelta) {
      throw new Error(
        "Stock sudah sama dengan nilai adjustment, tidak ada perubahan"
      );
    }
    // Selisih 0 (opname sesuai) dicatat apa adanya: tipe ADJUSTMENT,
    // qty 0 — stok tidak berubah, riwayat opname tetap ada.
    movementType = delta > 0 ? "IN" : delta < 0 ? "OUT" : "ADJUSTMENT";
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

import { z } from "zod";
import { MovementType } from "@prisma/client";

export const stockAdjustmentSchema = z.object({
  productId: z.string().min(1, "Produk wajib dipilih"),
  type: z.nativeEnum(MovementType, {
    errorMap: () => ({ message: "Tipe pergerakan tidak valid" }),
  }),
  quantity: z
    .number()
    .int("Quantity harus berupa angka bulat")
    .min(0, "Quantity tidak boleh negatif"),
  notes: z
    .string()
    .min(1, "Catatan wajib diisi")
    .max(500, "Catatan maksimal 500 karakter")
    .trim(),
  referenceType: z.string().optional().default("Manual Adjustment"),
  // Diterima demi kompatibilitas klien lama, tapi TIDAK PERNAH disimpan
  // (lihat createStockAdjustment): referenceId bebas bisa menipu
  // deteksi potong-stok surat jalan.
  referenceId: z.string().optional().nullable(),
}).refine(
  // Quantity 0 hanya sah untuk ADJUSTMENT (opname selisih nol / stok
  // akhir 0); IN/OUT/RETURN sebesar 0 tidak ada artinya.
  (data) =>
    data.type === MovementType.ADJUSTMENT || Number(data.quantity) > 0,
  { message: "Quantity harus lebih dari 0", path: ["quantity"] }
);

export const stockFilterSchema = z.object({
  search: z.string().optional(),
  categoryId: z.string().optional(),
  supplierId: z.string().optional(),
  movementType: z.nativeEnum(MovementType).optional(),
  dateFrom: z.coerce.date().optional(),
  dateTo: z.coerce.date().optional(),
  page: z.number().int().positive().default(1),
  // PENTEST FIX (22 Nov 2026, M11): batasi limit supaya tidak bisa dump massal.
  limit: z.number().int().positive().max(100).default(10),
});

export type StockAdjustmentInput = z.infer<typeof stockAdjustmentSchema>;
export type StockFilterInput = z.infer<typeof stockFilterSchema>;
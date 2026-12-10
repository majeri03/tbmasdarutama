import { z } from "zod";
import { DeliveryStatus } from "@prisma/client";

export const deliveryItemSchema = z.object({
  productId: z.string().min(1, "Produk wajib diisi"),
  unitId: z.string().min(1, "Satuan wajib diisi"),
  // FIX PENTEST (22 Nov 2026, L11): batas atas angka & panjang string.
  quantity: z.number().positive("Jumlah harus lebih dari 0").max(1_000_000, "Jumlah terlalu besar"),
  notes: z.string().max(500, "Catatan maksimal 500 karakter").optional(),
});

export const createDeliveryOrderSchema = z.object({
  customerId: z.string().min(1, "Pelanggan wajib diisi"),
  saleId: z.string().optional(),
  deliveryDate: z.coerce.date({
    required_error: "Tanggal pengiriman wajib diisi",
  }),
  driver: z.string().max(100, "Nama sopir maksimal 100 karakter").optional(),
  vehicle: z.string().max(100, "Kendaraan maksimal 100 karakter").optional(),
  notes: z.string().max(1000, "Catatan maksimal 1000 karakter").optional(),
  proofImage: z.string().max(500, "URL bukti maksimal 500 karakter").optional().nullable(),
  items: z.array(deliveryItemSchema).min(1, "Minimal satu barang wajib diisi").max(200, "Maksimal 200 barang"),
});

export const updateDeliveryStatusSchema = z.object({
  id: z.string().min(1, "ID surat jalan wajib diisi"),
  status: z.nativeEnum(DeliveryStatus),
  receivedBy: z.string().max(100, "Nama penerima maksimal 100 karakter").optional(),
  receivedDate: z.coerce.date().optional(),
  notes: z.string().max(1000, "Catatan maksimal 1000 karakter").optional(),
  proofImage: z.string().max(500, "URL bukti maksimal 500 karakter").optional().nullable(),
});

export const updateDeliveryOrderSchema = z.object({
  id: z.string().min(1, "ID surat jalan wajib diisi"),
  deliveryDate: z.coerce.date().optional(),
  driver: z.string().max(100, "Nama sopir maksimal 100 karakter").optional().nullable(),
  vehicle: z.string().max(100, "Kendaraan maksimal 100 karakter").optional().nullable(),
  notes: z.string().max(1000, "Catatan maksimal 1000 karakter").optional().nullable(),
  proofImage: z.string().max(500, "URL bukti maksimal 500 karakter").optional().nullable(),
  status: z.nativeEnum(DeliveryStatus).optional(),
  receivedBy: z.string().max(100, "Nama penerima maksimal 100 karakter").optional().nullable(),
  receivedDate: z.coerce.date().optional().nullable(),
});

export type CreateDeliveryOrderInput = z.infer<typeof createDeliveryOrderSchema>;
export type UpdateDeliveryStatusInput = z.infer<typeof updateDeliveryStatusSchema>;
export type UpdateDeliveryOrderInput = z.infer<typeof updateDeliveryOrderSchema>;
import { z } from "zod";
import { PaymentMethod } from "@prisma/client";

export const addSupplierPaymentSchema = z.object({
  debtId: z.string().min(1, "ID utang wajib diisi"),
  amount: z.number().positive("Jumlah harus lebih dari 0").max(1_000_000_000, "Jumlah terlalu besar"), // FIX PENTEST (22 Nov 2026, L11)
  // FIX AUDIT (7 Des 2026, WEB-LOG-09): bayar utang TIDAK BOLEH pakai
  // metode CREDIT — "membayar" utang secara kredit melunasi utang tanpa
  // ada uang masuk. Metode yang sah hanya yang benar-benar memindahkan
  // uang (UI modal bayar juga hanya menawarkan keempat ini).
  paymentMethod: z
    .nativeEnum(PaymentMethod, {
      required_error: "Metode pembayaran wajib diisi",
    })
    .refine((m) => m !== PaymentMethod.CREDIT, {
      message: "Pembayaran utang tidak bisa memakai metode CREDIT.",
    }),
  paymentDate: z.coerce.date({
    required_error: "Tanggal pembayaran wajib diisi",
  }).max(new Date(), "Tanggal pembayaran tidak boleh di masa depan"),
  notes: z.string().max(500, "Catatan maksimal 500 karakter").optional(),
});

export type AddSupplierPaymentInput = z.infer<typeof addSupplierPaymentSchema>;

// Metode bayar yang diterima skema (CREDIT dicoret oleh .refine() di atas).
// Dipakai state modal supaya tipenya sama persis dengan yang diterima action
// — kalau tidak, `next build` gagal: PaymentMethod penuh tidak bisa masuk
// ke AddSupplierPaymentInput (lihat PaymentModal).
export type SupplierDebtPaymentMethod =
  AddSupplierPaymentInput["paymentMethod"];
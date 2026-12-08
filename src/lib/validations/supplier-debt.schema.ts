import { z } from "zod";
import { PaymentMethod } from "@prisma/client";

export const addSupplierPaymentSchema = z.object({
  debtId: z.string().min(1, "Debt ID required"),
  amount: z.number().positive("Amount must be greater than 0").max(1_000_000_000, "Amount too large"), // FIX PENTEST (22 Nov 2026, L11)
  // FIX AUDIT (7 Des 2026, WEB-LOG-09): bayar utang TIDAK BOLEH pakai
  // metode CREDIT — "membayar" utang secara kredit melunasi utang tanpa
  // ada uang masuk. Metode yang sah hanya yang benar-benar memindahkan
  // uang (UI modal bayar juga hanya menawarkan keempat ini).
  paymentMethod: z
    .nativeEnum(PaymentMethod, {
      required_error: "Payment method is required",
    })
    .refine((m) => m !== PaymentMethod.CREDIT, {
      message: "Pembayaran utang tidak bisa memakai metode CREDIT.",
    }),
  paymentDate: z.coerce.date({
    required_error: "Payment date is required",
  }),
  notes: z.string().max(500, "Notes max 500 characters").optional(),
});

export type AddSupplierPaymentInput = z.infer<typeof addSupplierPaymentSchema>;

// Metode bayar yang diterima skema (CREDIT dicoret oleh .refine() di atas).
// Dipakai state modal supaya tipenya sama persis dengan yang diterima action
// — kalau tidak, `next build` gagal: PaymentMethod penuh tidak bisa masuk
// ke AddSupplierPaymentInput (lihat PaymentModal).
export type SupplierDebtPaymentMethod =
  AddSupplierPaymentInput["paymentMethod"];
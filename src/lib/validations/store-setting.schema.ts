import { z } from "zod";

// FIX PENTEST (22 Nov 2026, M11): semua field string diberi .max() supaya
// pengaturan toko tidak bisa diisi string raksasa (DoS penyimpanan /
// kerusakan tampilan invoice). Batas disesuaikan dengan isi yang wajar.
export const storeSettingSchema = z.object({
  name: z.string().min(1, "Nama toko tidak boleh kosong").max(100).optional().or(z.literal("")),
  tagline: z.string().max(200).optional().nullable(),
  logoUrl: z.string().max(500).optional().nullable(),
  phone: z.string().max(30).optional().nullable(),
  email: z.string().max(100).optional().nullable(),
  address: z.string().max(500).optional().nullable(),
  city: z.string().max(100).optional().nullable(),
  province: z.string().max(100).optional().nullable(),
  postalCode: z.string().max(10).optional().nullable(),
  website: z.string().max(200).optional().nullable(),
  instagram: z.string().max(100).optional().nullable(),
  facebook: z.string().max(100).optional().nullable(),
  whatsapp: z.string().max(30).optional().nullable(),
  taxNumber: z.string().max(30).optional().nullable(),
  bankName: z.string().max(100).optional().nullable(),
  bankAccount: z.string().max(50).optional().nullable(),
  bankHolder: z.string().max(100).optional().nullable(),
  invoiceLayoutType: z.string().max(50).optional().nullable(),
  invoicePaperSize: z.string().max(20).optional().nullable(),
  invoiceDocumentPaperSize: z.string().max(20).optional().nullable(),
  invoiceShowHeader: z.boolean().optional(),
  invoiceShowLogo: z.boolean().optional(),
  invoiceShowCustomerInfo: z.boolean().optional(),
  invoiceShowPaymentInfo: z.boolean().optional(),
  invoiceShowSignature: z.boolean().optional(),
  invoiceShowFooter: z.boolean().optional(),
  invoiceFooterTerms: z.string().max(2000).optional().nullable(),
  // PKG-A (23 Nov 2026, perbaikan 7 item #6): pengaturan poin loyalitas.
  // Hanya SUPER_ADMIN (updateStoreSetting memakai MANAGE_STORE_SETTINGS).
  pointsEnabled: z.boolean().optional(),
  pointsRupiahPerPoint: z.number().int().min(1, "Nilai rupiah per poin minimal Rp 1").max(1_000_000_000, "Nilai rupiah per poin terlalu besar").optional(),
  // PKG-H (23 Nov 2026, email pengingat utang): saklar email, jadwal
  // pengingat (hari lewat jatuh tempo, dipisah koma, maks 5 tonggak)
  // dan jendela "akan jatuh tempo" (hari sebelum jatuh tempo).
  debtEmailEnabled: z.boolean().optional(),
  // FIX AUDIT (9 Des 2026, LOG-420): nilai di luar 1–365 DITOLAK dengan
  // pesan, bukan dibuang diam-diam oleh parseReminderDays (dulu "999"
  // disimpan lalu dibaca kembali sebagai [3,7,30] tanpa pesan).
  debtReminderDays: z
    .string()
    .regex(/^(\d{1,3})(,\d{1,3}){0,4}$/, "Jadwal pengingat harus angka hari dipisah koma, mis. 3,7,30")
    .max(50)
    .refine(
      (v) => v.split(",").every((s) => {
        const n = Number(s);
        return Number.isInteger(n) && n >= 1 && n <= 365;
      }),
      { message: "Hari pengingat harus 1–365" }
    )
    .optional(),
  debtEmailDaysBefore: z.number().int().min(0, "Jendela 'akan jatuh tempo' minimal 0 hari").max(30, "Jendela 'akan jatuh tempo' maksimal 30 hari").optional(),
  // FIX AUDIT (9 Des 2026, LOG-410): saklar push utang jatuh tempo.
  debtPushEnabled: z.boolean().optional(),
});

export type StoreSettingFormValues = z.infer<typeof storeSettingSchema>;

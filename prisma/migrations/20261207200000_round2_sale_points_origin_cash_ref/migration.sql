-- Round 2 P5 — tiga kolom baru untuk penjualan & kas:
--   (b) Sale.pointsEarned — poin yang diberikan saat penjualan dibuat,
--       dipakai pembatalan/edit sebagai sumber kebenaran (bukan tarif
--       saat ini). Default 0; penjualan lama (sebelum migrasi) ikut 0
--       karena poin historis TIDAK bisa dihitung ulang dengan andal
--       (tarif saat itu tidak tercatat). Pembatalan penjualan lama
--       memakai fallback hitung-ulang dari grandTotal + tarif saat ini
--       (lihat reverseSalePoints).
--   (d) Sale.origin — enum MANUAL/POS/AUTO_DO, pengganti deteksi string
--       "Auto-Invoice DO:" di notes. Backfill: penjualan lama yang
--       notes-nya diawali prefix itu jadi AUTO_DO.
--   (c) CashMovement.saleId — tautan eksplisit ke penjualan, pengganti
--       pencarian by description "Penjualan <invoice>". Backfill: dari
--       description "Penjualan <invoice>" / "Pembatalan <invoice>".
--
-- WAJIB jalankan `npx prisma migrate deploy` sebelum deploy patch ini
-- (dan `npx prisma generate` setelahnya). Aman dijalankan ulang:
-- kolom memakai IF NOT EXISTS, INSERT/UPDATE backfill idempotent.
CREATE TYPE "SaleOrigin" AS ENUM ('MANUAL', 'POS', 'AUTO_DO');

ALTER TABLE "sales" ADD COLUMN IF NOT EXISTS "pointsEarned" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "sales" ADD COLUMN IF NOT EXISTS "origin" "SaleOrigin" NOT NULL DEFAULT 'MANUAL';
ALTER TABLE "cash_movements" ADD COLUMN IF NOT EXISTS "saleId" TEXT;

CREATE INDEX IF NOT EXISTS "cash_movements_saleId_idx" ON "cash_movements"("saleId");

-- Backfill origin dari notes lama.
UPDATE "sales" SET "origin" = 'AUTO_DO' WHERE "notes" LIKE 'Auto-Invoice DO:%';

-- Backfill saleId dari description (kas masuk penjualan + kas keluar pembatalan).
UPDATE "cash_movements" cm SET "saleId" = s."id"
FROM "sales" s
WHERE cm."saleId" IS NULL
  AND (cm."description" = 'Penjualan ' || s."invoiceNumber"
       OR cm."description" = 'Pembatalan ' || s."invoiceNumber");

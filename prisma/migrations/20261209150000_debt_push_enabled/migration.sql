-- FIX AUDIT (9 Des 2026, LOG-410): saklar push utang jatuh tempo.
-- Sebelumnya saklar email (debtEmailEnabled) TIDAK memengaruhi push
-- sama sekali dan tidak ada cara mematikan push dari UI.
-- Default true (perilaku lama dipertahankan).
--
-- WAJIB jalankan `npx prisma migrate deploy` sebelum deploy patch ini
-- (dan `npx prisma generate` setelahnya). Aman dijalankan ulang.
ALTER TABLE "store_settings" ADD COLUMN IF NOT EXISTS "debtPushEnabled" BOOLEAN NOT NULL DEFAULT true;

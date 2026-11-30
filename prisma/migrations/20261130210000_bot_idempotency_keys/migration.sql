-- Fase 1 W1 (30 Nov 2026, patch v2.9.4) — idempotency untuk tulis API bot.
-- Satu baris per (kunci, endpoint): kunci dari header Idempotency-Key
-- (bot mengirim ID draf pending), requestHash = SHA-256 body (JSON kunci
-- terurut), responseJson = snapshot `data` respons sukses, status = kode
-- HTTP sukses saat pertama ditulis. Snapshot HANYA ditulis sesudah
-- handler sukses; tanpa snapshot, retry boleh jalan lagi.
-- Respons bot tidak pernah berisi buyPrice / password / token, jadi
-- snapshot aman disimpan di sini.
--
-- WAJIB jalankan `npx prisma migrate deploy` sebelum deploy patch ini
-- (dan `npx prisma generate` setelahnya, supaya Prisma Client kenal
-- model IdempotencyKey). Aman dijalankan ulang: migrasi tercatat sekali
-- di _prisma_migrations.
CREATE TABLE "bot_idempotency_keys" (
  "key" TEXT NOT NULL,
  "endpoint" TEXT NOT NULL,
  "requestHash" TEXT NOT NULL,
  "status" INTEGER,
  "responseJson" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "bot_idempotency_keys_pkey" PRIMARY KEY ("key", "endpoint")
);

CREATE INDEX "bot_idempotency_keys_createdAt_idx" ON "bot_idempotency_keys"("createdAt");

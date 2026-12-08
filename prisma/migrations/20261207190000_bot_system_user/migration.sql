-- Round 2 (WEB-LOG-07) — akun sistem BOT sebagai actor tulis bot.
--
-- Masalah lama: semua tulis bot diatribusikan ke SUPER_ADMIN AKTIF
-- pertama (getBotActorUserId). Jejak audit tidak bisa membedakan siapa
-- yang memicu via bot, dan bila tidak ada SUPER_ADMIN aktif, SEMUA
-- tulis bot gagal 500 (single point of failure administratif).
--
-- Perbaikan: satu akun sistem khusus, BUKAN manusia:
--   id 'bot-system-user', email bot@system.local, role SUPER_ADMIN,
--   isActive=false (TIDAK BISA login — auth.ts & jwt.ts menolak user
--   nonaktif), isSystem=true, password = marker non-login (bukan hash
--   bcrypt; pola yang sama dipakai seed untuk akun admin/kasir yang
--   dinonaktifkan). Role SUPER_ADMIN dipertahankan karena beberapa
--   field (mis. createdById) dan pemeriksaan lama mengharapkan actor
--   ber-role itu; akun ini tidak pernah dipakai login, jadi role-nya
--   tidak memberi akses apa pun.
--
-- WAJIB jalankan `npx prisma migrate deploy` sebelum deploy patch ini
-- (dan `npx prisma generate` setelahnya, supaya Prisma Client kenal
-- kolom User.isSystem). Aman dijalankan ulang: INSERT memakai
-- ON CONFLICT DO NOTHING dan kolom memakai IF NOT EXISTS.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "isSystem" BOOLEAN NOT NULL DEFAULT false;

INSERT INTO "users" ("id", "name", "email", "password", "role", "phone", "address", "isActive", "isSystem", "tokenVersion", "createdAt", "updatedAt")
VALUES ('bot-system-user', 'BOT (Sistem)', 'bot@system.local', 'DISABLED-BOT-SYSTEM-USER-NO-LOGIN', 'SUPER_ADMIN', NULL, NULL, false, true, 0, NOW(), NOW())
ON CONFLICT ("email") DO NOTHING;

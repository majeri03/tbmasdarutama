# TB Masdar Utama

Aplikasi kasir dan manajemen toko untuk TB Masdar Utama, toko bahan bangunan di Maros, Sulawesi Selatan. Dipakai untuk operasional harian toko: transaksi kasir, stok, surat jalan, utang-piutang, sampai laporan.

Live: [masdarutama.tech](https://masdarutama.tech)

![Dashboard](image-1.png)

## Fitur

- **POS** — transaksi tunai dan kredit, diskon per item dan per tipe pelanggan (reguler/grosir/proyek), cetak dan unduh invoice.
- **Produk** — multi satuan dengan harga jual dan beli per satuan, stok minimum, foto produk.
- **Stok** — mutasi otomatis dari penjualan/pembelian, adjustment manual, stock opname, riwayat pergerakan.
- **Penjualan & pembelian** — invoice, retur, pembatalan dengan konfirmasi password, purchase order dan penerimaan barang.
- **Pengiriman** — surat jalan (delivery order) dari penjualan, status pengiriman, armada dan GPS.
- **Utang & piutang** — utang supplier dan piutang customer dengan cicilan, jatuh tempo, dan email ringkasan pengingat terjadwal.
- **Kas** — saldo dan mutasi kas yang terhubung ke penjualan, pembelian, dan pembayaran utang/piutang.
- **Salesman & poin loyalitas** — fee salesman per penjualan, poin customer dari belanja lunas.
- **Laporan** — penjualan, pembelian, inventory, keuangan, piutang & hutang, daftar produk.
- **Pengguna & akses** — role Super Admin, Admin, dan Kasir, dengan pengaturan akses halaman per role.
- **Landing page publik** — profil toko dan katalog produk.
- **API bot & mobile** — endpoint untuk bot WhatsApp toko (Madama) dan aplikasi mobile, dengan idempotency key untuk operasi tulis.

| POS | Landing page |
|---|---|
| ![POS](image.png) | ![Landing page](image-2.png) |

## Teknologi

- Next.js 16 (App Router) dan React 19, TypeScript
- Prisma ORM dengan PostgreSQL
- NextAuth untuk autentikasi, Turnstile untuk proteksi form login
- Tailwind CSS
- Cloudflare R2 untuk penyimpanan file dan foto produk
- Nodemailer (SMTP) untuk email transaksi dan pengingat utang
- Vitest untuk unit test, Playwright untuk end-to-end test
- Deploy di Vercel, termasuk cron harian untuk pemeriksaan utang jatuh tempo

## Menjalankan lokal

```bash
git clone https://github.com/majeri03/tbmasdarutama.git
cd tbmasdarutama
npm install
```

Buat file `.env` untuk konfigurasi lokal: koneksi database, secret autentikasi, penyimpanan file, email, dan secret cron. File `.env` tidak ikut ter-commit; di production variabel yang sama diatur lewat dashboard Vercel. Perlu dicatat, secret cron harus dibuat manual di Vercel — Vercel tidak membuatnya otomatis.

```bash
npx prisma migrate deploy
npm run dev
```

Aplikasi jalan di `http://localhost:3000`.

## Skrip

| Perintah | Fungsi |
|---|---|
| `npm run dev` | Development server |
| `npm run build` | Build production (termasuk `prisma generate`) |
| `npm run start` | Jalankan hasil build |
| `npm run lint` | ESLint |
| `npm test` | Unit test (Vitest) |
| `npm run test:e2e` | End-to-end test (Playwright) |
| `npm run db:studio` | Prisma Studio |
| `npm run db:seed` | Seed database |

## Struktur

```
src/app          Halaman (landing, login, dashboard) dan API route
src/lib/actions  Server action per modul (POS, penjualan, stok, utang, dll)
src/lib          Auth, Prisma client, validasi, utilitas
src/components   Komponen UI bersama
prisma           Skema database dan migrasi
e2e              Tes end-to-end Playwright
```

## Catatan

- Uang disimpan sebagai `Decimal(15,2)`; pembulatan fee dan poin memakai `Math.floor` sesuai aturan toko.
- Kasir bisa membaca data penjualan, invoice, surat jalan, dan utang-piutang; operasi tulis dibatasi per role di server, bukan hanya disembunyikan di UI.
- Operasi tulis dari bot dan mobile memakai idempotency key supaya kiriman ulang tidak menggandakan transaksi.

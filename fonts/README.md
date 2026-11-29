# Font invoice (WS-4, 29 Nov 2026)

Folder ini berisi font yang dipakai untuk me-render invoice jadi PNG
(`GET /api/bot/invoices/[id]/image`).

- `DejaVuSans.ttf` + `DejaVuSans-Bold.ttf` — font gratis (lisensi
  DejaVu, boleh didistribusikan ulang), dipakai karena di Vercel TIDAK
  ADA font sistem. sharp/librsvg hanya bisa memakai font lewat
  fontconfig, jadi font harus ada sebagai file di server.
- `fonts.conf` — konfigurasi fontconfig yang mengarahkan pencarian font
  ke folder ini. Dipakai lewat env `FONTCONFIG_PATH` yang di-set runtime
  oleh `src/lib/bot-invoice-image.ts` (bukan hardcode path di config,
  karena path build dan path runtime di Vercel berbeda).

JANGAN hapus atau pindahkan folder ini tanpa mengganti jalur render
gambar — kalau font tidak ketemu, PNG invoice akan ter-render KOSONG
(tanpa teks, tanpa error). Route image memeriksa keberadaan file-file
ini di tiap request dan mengembalikan 500 yang jelas kalau hilang,
supaya tidak pernah mengirim gambar kosong ke grup WhatsApp.

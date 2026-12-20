/**
 * Rate limit berbasis database (pentest 22 Nov 2026, M28).
 *
 * Menggantikan semua Map in-memory per instance (login mobile, login web,
 * ganti password, reset password) yang tidak berlaku antar-instance
 * serverless Vercel. Hitungan disimpan di tabel `rate_limits`
 * (model RateLimit, migrasi 20261122230000_rate_limit).
 *
 * Semantik mengikuti kode lama:
 * - isRateLimited(): cek saja, tanpa mencatat.
 * - recordRateLimitHit(): catat satu percobaan; jendela direset kalau
 *   sudah kedaluwarsa.
 * - clearRateLimit(): hapus hitungan (dipanggil saat login berhasil).
 *
 * Kalau database sedang tidak bisa dijangkau, fungsi-fungsi ini gagal
 * TERBUKA (isRateLimited -> false) supaya rate limit tidak memblokir
 * login saat DB bermasalah — login itu sendiri tetap akan gagal di
 * langkah berikutnya kalau DB memang mati. Semua kegagalan dicatat
 * ke console.error server.
 * PENGECUALIAN (FIX AUDIT 9 Des 2026, LOG-314/WEB-SEC-06): untuk jalur
 * LOGIN dan GANTI PASSWORD, fail-open berarti penyerang bisa
 * brute-force gratis saat DB setengah-mati. Jalur itu memakai
 * `isRateLimitedOrError` yang membedakan "tidak terbatas" dari
 * "ceknya error" — kalau ceknya error, login/ganti password DITOLAK
 * (fail-closed, 429). Login yang sah tidak dirugikan melebihi kondisi
 * DB-mati itu sendiri (login butuh DB juga). Rate limit non-login
 * tetap fail-open seperti sebelumnya.
 */
import prisma from "@/lib/prisma";

/**
 * Ambil IP client dari header.
 * SECURITY FIX (pentest M2): pakai elemen TERAKHIR X-Forwarded-For —
 * elemen itu ditambahkan proxy tepercaya (Vercel). Elemen pertama
 * adalah nilai kiriman client dan bisa dipalsukan sembarang, jadi
 * memakainya membuat penyerang bisa membuat kunci rate limit baru
 * di tiap percobaan.
 */
export function getClientIp(headers: Headers): string {
  const xff = headers.get("x-forwarded-for");
  if (xff) {
    const parts = xff
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length > 0) return parts[parts.length - 1];
  }
  // Header IP resmi Vercel (kalau ada) sebagai cadangan.
  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  return "unknown";
}

export async function isRateLimited(
  key: string,
  maxAttempts: number,
  windowMs: number
): Promise<boolean> {
  const { limited } = await isRateLimitedOrError(key, maxAttempts, windowMs);
  return limited;
}

/**
 * FIX AUDIT (9 Des 2026, LOG-314) — varian fail-closed untuk jalur
 * login/ganti password. Mengembalikan `{ limited, error }`:
 * - error=false, limited=true/false: hasil cek normal.
 * - error=true: DB tidak bisa dijangkau saat cek — pemanggil WAJIB
 *   menolak (429), bukan mengizinkan. Kegagalan dicatat menonjol.
 */
export async function isRateLimitedOrError(
  key: string,
  maxAttempts: number,
  windowMs: number
): Promise<{ limited: boolean; error: boolean }> {
  try {
    const row = await prisma.rateLimit.findUnique({ where: { key } });
    if (!row) return { limited: false, error: false };
    if (Date.now() - row.windowStart.getTime() > windowMs)
      return { limited: false, error: false };
    return { limited: row.count >= maxAttempts, error: false };
  } catch (error) {
    console.error(
      "[RATE_LIMIT_CHECK_ERROR_FAIL_CLOSED] cek rate limit gagal karena DB — jalur login/ganti password DITOLAK:",
      key,
      error
    );
    return { limited: false, error: true };
  }
}

export async function recordRateLimitHit(
  key: string,
  windowMs: number
): Promise<void> {
  try {
    const now = new Date();
    const row = await prisma.rateLimit.findUnique({ where: { key } });
    if (!row || now.getTime() - row.windowStart.getTime() > windowMs) {
      await prisma.rateLimit.upsert({
        where: { key },
        create: { key, count: 1, windowStart: now },
        update: { count: 1, windowStart: now },
      });
    } else {
      await prisma.rateLimit.update({
        where: { key },
        data: { count: { increment: 1 } },
      });
    }
    // Sapu oportunistik baris yang sudah sangat kedaluwarsa supaya tabel
    // tidak tumbuh tanpa batas. Best-effort; kegagalan diabaikan.
    try {
      await prisma.rateLimit.deleteMany({
        where: {
          windowStart: { lt: new Date(Date.now() - 24 * 60 * 60 * 1000) },
        },
      });
    } catch {
      // Abaikan — pembersihan bukan bagian kritis.
    }
  } catch (error) {
    console.error("[RATE_LIMIT_RECORD_ERROR]", key, error);
  }
}

/**
 * Klaim SATU slot rate limit secara ATOMIK: cek batas + naikkan hitungan
 * dalam satu update bersyarat, jadi kiriman bersamaan tidak bisa lolos
 * berbarengan melewati batas (pola cek-lalu-catat isRateLimited +
 * recordRateLimitHit bisa dilewati gelombang request paralel).
 * Mengembalikan true bila slot didapat (request boleh jalan), false bila
 * jatah jendela ini sudah habis.
 *
 * Gagal TERBUKA saat DB error (true), sama seperti isRateLimited untuk
 * jalur non-login: gerbang utama OTP adalah batas percobaan per token
 * yang atomik, rate limit IP hanya lapisan tambahan.
 */
export async function claimRateLimitSlot(
  key: string,
  maxAttempts: number,
  windowMs: number
): Promise<boolean> {
  try {
    // Maksimal 3 putaran: tiap putaran kalah balapan berarti pemenang
    // sudah mengubah baris (membuat/mereset/menaikkan), putaran berikut
    // menilai keadaan terbaru.
    for (let round = 0; round < 3; round++) {
      const now = new Date();
      const cutoff = new Date(now.getTime() - windowMs);

      // Jalur utama: jendela masih hidup dan hitungan di bawah batas.
      const claimed = await prisma.rateLimit.updateMany({
        where: { key, count: { lt: maxAttempts }, windowStart: { gt: cutoff } },
        data: { count: { increment: 1 } },
      });
      if (claimed.count > 0) return true;

      const row = await prisma.rateLimit.findUnique({ where: { key } });
      if (!row) {
        // Baris belum ada: buat dengan hitungan 1. Kalau request lain
        // membuatnya duluan (P2002), ulangi putaran untuk ikut antre.
        try {
          await prisma.rateLimit.create({
            data: { key, count: 1, windowStart: now },
          });
          return true;
        } catch {
          continue;
        }
      }
      if (row.windowStart.getTime() <= cutoff.getTime()) {
        // Jendela kedaluwarsa: reset bersyarat — hanya satu request
        // bersamaan yang menang reset, sisanya mengulang putaran dan
        // antre di jalur utama.
        const reset = await prisma.rateLimit.updateMany({
          where: { key, windowStart: { lte: cutoff } },
          data: { count: 1, windowStart: now },
        });
        if (reset.count > 0) return true;
        continue;
      }
      // Jendela hidup. Kalau hitungan masih di bawah batas, klaim
      // utama tadi kalah balapan (baris baru dibuat/direset request
      // lain) — ulangi putaran untuk ikut antre. Kalau sudah mencapai
      // batas, jatah memang habis.
      if (row.count < maxAttempts) continue;
      return false;
    }
    return false;
  } catch (error) {
    console.error("[RATE_LIMIT_CLAIM_ERROR_FAIL_OPEN]", key, error);
    return true;
  }
}

export async function clearRateLimit(key: string): Promise<void> {
  try {
    await prisma.rateLimit.delete({ where: { key } });
  } catch {
    // Baris mungkin sudah tidak ada — bukan error.
  }
}

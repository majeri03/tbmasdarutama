/**
 * Idempotency untuk server action web (klik dobel POS / DO manual /
 * produk) — memakai tabel & pola yang SAMA dengan route API
 * (src/lib/bot-idempotency.ts), bukan sistem baru.
 *
 * Bedanya dari route API:
 * - Kunci dikirim klien sebagai argumen action (UUID per niat
 *   transaksi, lihat src/lib/pure/idempotency-intent.ts), bukan header.
 * - Endpoint disimpan per pengirim: `action:<nama>:<userId>`. Kunci
 *   yang sama dari pengguna lain tidak saling mengunci, dan snapshot
 *   respons hanya bisa di-replay oleh pemilik kuncinya sendiri.
 * - Hasil action adalah objek { success, ... }, jadi replay
 *   mengembalikan snapshot objek itu apa adanya; konflik / masih
 *   diproses dikembalikan sebagai { success: false, error } supaya
 *   pemanggil tidak perlu cabang khusus.
 *
 * Aturan yang diwarisi dari bot-idempotency:
 * - Kunci sama + isi sama + sudah sukses -> snapshot lama, handler
 *   TIDAK jalan lagi (tidak ada penjualan/stok/kas kedua).
 * - Kunci sama + isi sama + kiriman pertama masih jalan -> ditolak
 *   "sedang diproses" (reservasi basi > 5 menit boleh diambil alih).
 * - Kunci sama + isi beda -> ditolak konflik.
 * - Handler gagal -> reservasi dilepas, retry boleh jalan lagi.
 * - Tanpa kunci / kunci tidak valid -> jalan normal seperti dulu
 *   (kompatibel mundur untuk APK & pemanggil lama).
 * - DB idempotency bermasalah -> fail-open dengan log menonjol
 *   (dedupe tidak boleh memblokir kasir), sama seperti route API.
 *
 * Snapshot tidak kedaluwarsa (sama seperti pola lama): kunci adalah
 * UUID acak per niat, jadi replay lama yang sah memang harus
 * mengembalikan hasil pertama, bukan membuat transaksi baru.
 * Snapshot TIDAK BOLEH berisi buyPrice — pemanggil yang datanya
 * mengandung harga beli wajib mengoper `sanitizeSnapshot`.
 */
import {
  checkIdempotency,
  saveIdempotency,
  releaseIdempotencyReservation,
  type IdempotencyStore,
} from "@/lib/bot-idempotency";

export const IDEMPOTENCY_CONFLICT_MESSAGE =
  "Kiriman ini bentrok dengan kiriman sebelumnya. Muat ulang halaman lalu coba lagi.";
export const IDEMPOTENCY_PROCESSING_MESSAGE =
  "Transaksi yang sama sedang diproses. Tunggu sebentar, jangan klik lagi.";

/** Kunci dari klien: trim, maks 255, hanya karakter aman UUID/ID. */
export function normalizeActionIdempotencyKey(
  raw: string | null | undefined
): string | null {
  if (typeof raw !== "string") return null;
  const key = raw.trim();
  if (!key || key.length > 255) return null;
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(key)) return null;
  return key;
}

/** Endpoint tersimpan, dibatasi per pengirim (lihat header file). */
export function scopedIdempotencyEndpoint(name: string, userId: string): string {
  return `${name}:${userId}`;
}

export interface RunIdempotentActionOptions<R extends { success: boolean }> {
  /** Kunci mentah dari klien (belum dinormalisasi). */
  key: string | null | undefined;
  /** Nama action, mis. "action:pos:create". */
  action: string;
  /** Pemilik kunci — snapshot hanya di-replay ke pengguna ini. */
  userId: string;
  /** Isi kiriman; di-hash untuk membedakan "isi sama" vs "isi beda". */
  payload: unknown;
  /** Handler asli; hanya jalan bila bukan replay/konflik. */
  run: () => Promise<R>;
  /** Bersihkan snapshot sebelum disimpan (mis. nol-kan buyPrice). */
  sanitizeSnapshot?: (result: R) => unknown;
  /** Store pengganti untuk test; produksi memakai adapter Prisma. */
  store?: IdempotencyStore;
}

/**
 * Jalankan handler dengan pengaman klik dobel.
 * Replay mengembalikan snapshot hasil pertama (bentuk sama dengan
 * hasil sukses), jadi klien menampilkan invoice/DO/produk yang sama.
 */
export async function runIdempotentAction<R extends { success: boolean }>(
  options: RunIdempotentActionOptions<R>
): Promise<R> {
  const key = normalizeActionIdempotencyKey(options.key);
  if (!key) return options.run();

  const endpoint = scopedIdempotencyEndpoint(options.action, options.userId);
  const check = await checkIdempotency(key, endpoint, options.payload, options.store);
  if (check.kind === "replay") return check.body as R;
  if (check.kind === "conflict") {
    return { success: false, error: IDEMPOTENCY_CONFLICT_MESSAGE } as unknown as R;
  }
  if (check.kind === "processing") {
    return { success: false, error: IDEMPOTENCY_PROCESSING_MESSAGE } as unknown as R;
  }

  let result: R;
  try {
    result = await options.run();
  } catch (error) {
    // Handler melempar = transaksi DB-nya batal; lepas reservasi
    // supaya retry dengan kunci yang sama tidak terkunci 5 menit.
    await releaseIdempotencyReservation(key, endpoint, options.payload, options.store);
    throw error;
  }

  if (result.success) {
    const snapshot = options.sanitizeSnapshot
      ? options.sanitizeSnapshot(result)
      : result;
    await saveIdempotency(key, endpoint, options.payload, 200, snapshot, options.store);
  } else {
    await releaseIdempotencyReservation(key, endpoint, options.payload, options.store);
  }
  return result;
}

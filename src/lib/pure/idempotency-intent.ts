/**
 * Kunci idempotency per NIAT transaksi di klien (klik dobel / retry).
 *
 * Satu niat = satu isi payload. Selama isi payload belum berubah,
 * klik kedua / retry jaringan memakai kunci yang SAMA, jadi server
 * mengenali kiriman kedua sebagai pengulangan dan tidak membuat
 * transaksi kedua. Begitu isi payload berubah (kasir mengubah
 * keranjang sesudah gagal), kunci diganti baru — kunci lama tidak
 * boleh dipakai untuk isi lain (server menolaknya sebagai konflik).
 *
 * Modul murni tanpa import server, aman dipakai komponen klien.
 */

export interface IdempotencyIntent {
  key: string;
  fingerprint: string;
}

/** Kunci acak baru. crypto.randomUUID ada di browser modern & Node. */
export function newIdempotencyKey(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  // Cadangan untuk browser sangat lama: cukup unik untuk satu sesi kasir.
  return `key-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * Tentukan kunci untuk payload ini.
 * - Payload sama dengan niat sebelumnya -> kunci lama dipakai lagi.
 * - Payload beda / belum ada niat -> kunci baru.
 * Mengembalikan state baru yang harus disimpan pemanggil (mis. di ref).
 */
export function resolveIntentKey(
  previous: IdempotencyIntent | null,
  payload: unknown,
  generate: () => string = newIdempotencyKey
): IdempotencyIntent {
  const fingerprint = JSON.stringify(payload) ?? "null";
  if (previous && previous.fingerprint === fingerprint) return previous;
  return { key: generate(), fingerprint };
}

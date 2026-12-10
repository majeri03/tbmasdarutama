/**
 * Hash payload idempotency MURNI (round 2, P1) — tanpa import
 * Prisma/Next. Dipindahkan dari `src/lib/bot-idempotency.ts` tanpa
 * perubahan perilaku; modul itu mengimpor ulang dari sini.
 */
import crypto from "node:crypto";

/**
 * Serialisasi JSON deterministik: kunci objek diurutkan, supaya dua
 * body yang isinya sama tapi urutan kuncinya beda menghasilkan hash
 * yang sama. undefined di dalam objek diabaikan (seperti JSON.stringify).
 */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  // FIX AUDIT (9 Des 2026, LOG-308): Date diserialisasi via ISO —
  // dulu Date diperlakukan sebagai objek kosong ("{}"), jadi dua
  // payload yang hanya berbeda di field Date menghasilkan hash sama.
  if (value instanceof Date) {
    return JSON.stringify(value.toISOString());
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => stableStringify(v)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((k) => record[k] !== undefined)
    .sort();
  return `{${keys
    .map((k) => `${JSON.stringify(k)}:${stableStringify(record[k])}`)
    .join(",")}}`;
}

/** Hash SHA-256 dari body (dipakai membandingkan "payload sama?"). */
export function hashIdempotencyPayload(body: unknown): string {
  return crypto
    .createHash("sha256")
    .update(stableStringify(body), "utf8")
    .digest("hex");
}

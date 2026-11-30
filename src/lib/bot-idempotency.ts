/**
 * Fase 1 W1 (30 Nov 2026, patch v2.9.4) — idempotency untuk tulis API bot.
 *
 * Masalah (audit Fase 0 §4.3): TIDAK ADA idempotency di tulis web mana
 * pun. Retry bot atas POST yang sama (mis. timeout padahal server sudah
 * menulis) membuat transaksi KEDUA: penjualan ganda, pembayaran piutang
 * ganda, penyesuaian stok ganda.
 *
 * Cara pakai di route POST bot (setelah auth + parse body, sebelum
 * validasi/handler jalan):
 *
 *   const idemKey = getIdempotencyKey(request);
 *   const idem = idemKey
 *     ? await checkIdempotency(idemKey, "/api/bot/sales", body)
 *     : null;
 *   if (idem?.kind === "replay") return replayIdempotentResponse(idem);
 *   if (idem?.kind === "conflict")
 *     return botErr("Kunci ini sudah dipakai dengan isi yang berbeda.", 409);
 *   // ... handler jalan seperti biasa ...
 *   // Sesudah handler SUKSES (tepat sebelum return botOk):
 *   if (idemKey) await saveIdempotency(idemKey, "/api/bot/sales", body, 200, responseBody);
 *
 * Aturan:
 * - Kunci diambil dari header Idempotency-Key (bot mengirim ID draf
 *   pending). Header tidak ada -> lanjut normal tanpa idempotency
 *   (kompatibel mundur; pemanggil lama tidak pecah).
 * - Kunci sama + payload sama -> kembalikan snapshot respons tersimpan
 *   (status sukses yang sama), handler TIDAK dijalankan lagi.
 * - Kunci sama + payload beda -> 409 (kunci tidak boleh dipakai ulang
 *   untuk isi lain).
 * - Snapshot HANYA disimpan sesudah handler sukses. Validasi gagal /
 *   error server -> tidak ada snapshot, retry dengan kunci yang sama
 *   boleh jalan lagi.
 * - Kunci dibatasi satu endpoint (@@unique([key, endpoint])) supaya
 *   kunci yang sama di endpoint lain tidak saling mengunci.
 * - Fail-open: kalau tabel/DB bermasalah, cek/save gagal diam-diam
 *   (console.error) dan request tetap jalan seperti tanpa idempotency —
 *   idempotency tidak boleh memblokir tulis saat DB bermasalah.
 * - TIDAK PERNAH mencatat kunci API / token di sini: yang disimpan
 *   hanya kunci idempotency bot + hash payload + snapshot respons
 *   (respons bot tidak pernah berisi buyPrice / password / token).
 */
import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";

/** Panjang kunci maksimum (kolom key TEXT, tapi dibatasi supaya header aneh ditolak lunak). */
const MAX_KEY_LENGTH = 255;

/**
 * Ambil kunci dari header Idempotency-Key. Kosong / hanya spasi /
 * lebih dari 255 karakter -> null (diperlakukan seperti tidak ada
 * kunci: lanjut normal tanpa idempotency).
 */
export function getIdempotencyKey(request: Request): string | null {
  const raw = request.headers.get("Idempotency-Key")?.trim();
  if (!raw || raw.length > MAX_KEY_LENGTH) return null;
  return raw;
}

/**
 * Serialisasi JSON deterministik: kunci objek diurutkan, supaya dua
 * body yang isinya sama tapi urutan kuncinya beda menghasilkan hash
 * yang sama. undefined di dalam objek diabaikan (seperti JSON.stringify).
 */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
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

export type IdempotencyCheck =
  | { kind: "proceed" }
  | { kind: "replay"; status: number; body: unknown }
  | { kind: "conflict" };

/**
 * Cek kunci SEBELUM handler jalan.
 * - Belum ada baris -> { kind: "proceed" }.
 * - Ada baris, hash sama, snapshot tersimpan -> { kind: "replay", ... }.
 * - Ada baris, hash beda -> { kind: "conflict" }.
 * - Ada baris tapi belum ada snapshot (handler sebelumnya tidak sempat
 *   menyimpan, mis. crash sesudah tulis) -> "proceed" supaya retry
 *   tidak terkunci selamanya; snapshot akan ditimpa sesudah sukses.
 * - DB error -> "proceed" (fail-open, lihat header file).
 */
export async function checkIdempotency(
  key: string,
  endpoint: string,
  body: unknown
): Promise<IdempotencyCheck> {
  const requestHash = hashIdempotencyPayload(body);
  try {
    const row = await prisma.idempotencyKey.findUnique({
      where: { key_endpoint: { key, endpoint } },
      select: { requestHash: true, status: true, responseJson: true },
    });
    if (!row) return { kind: "proceed" };
    if (row.requestHash !== requestHash) return { kind: "conflict" };
    if (row.responseJson === null || row.responseJson === undefined) {
      return { kind: "proceed" };
    }
    return {
      kind: "replay",
      status: row.status ?? 200,
      body: row.responseJson,
    };
  } catch (error) {
    console.error("[BOT_IDEMPOTENCY_CHECK_ERROR]", endpoint, error);
    return { kind: "proceed" };
  }
}

/**
 * Simpan snapshot respons sesudah handler SUKSES. Dipanggil tepat
 * sebelum `return botOk(responseBody)` — responseBody adalah objek
 * `data` yang sama yang dikirim ke client (tanpa pembungkus
 * { success, ... }; pembungkus ditambahkan lagi saat replay).
 *
 * Snapshot dinormalisasi dulu lewat JSON round-trip (Date -> string
 * ISO, undefined dibuang) supaya isinya PERSIS sama dengan yang
 * diterima client lewat NextResponse.json — dan supaya kolom Json
 * Prisma hanya menerima JSON murni.
 *
 * Upsert manual (create, lalu updateMany bila bentrok P2002) supaya
 * baris yang kuncinya sama tapi hash-nya beda TIDAK PERNAH ditimpa:
 * update hanya jalan bila key + endpoint + requestHash cocok.
 */
export async function saveIdempotency(
  key: string,
  endpoint: string,
  body: unknown,
  status: number,
  responseBody: unknown
): Promise<void> {
  const requestHash = hashIdempotencyPayload(body);
  // Normalisasi JSON murni (lihat docstring di atas).
  let snapshot: Prisma.InputJsonValue;
  try {
    snapshot = JSON.parse(JSON.stringify(responseBody)) as Prisma.InputJsonValue;
  } catch (error) {
    console.error("[BOT_IDEMPOTENCY_SAVE_ERROR]", endpoint, error);
    return;
  }
  try {
    await prisma.idempotencyKey.create({
      data: {
        key,
        endpoint,
        requestHash,
        status,
        responseJson: snapshot,
      },
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      // Balapan: baris sudah dibuat request lain yang bersamaan.
      // Timpa HANYA bila hash-nya sama (isi sama) — kalau beda, kunci
      // itu memang konflik dan snapshot orang lain harus dipertahankan.
      try {
        await prisma.idempotencyKey.updateMany({
          where: { key, endpoint, requestHash },
          data: {
            status,
            responseJson: snapshot,
          },
        });
      } catch (inner) {
        console.error("[BOT_IDEMPOTENCY_SAVE_ERROR]", endpoint, inner);
      }
      return;
    }
    console.error("[BOT_IDEMPOTENCY_SAVE_ERROR]", endpoint, error);
  }
}

/**
 * Kembalikan snapshot tersimpan sebagai respons HTTP yang sama seperti
 * saat pertama ditulis: { success: true, data: <snapshot> } dengan
 * status yang sama. Snapshot disimpan sebagai `data` saja (lihat
 * saveIdempotency), jadi pembungkus { success } ditambahkan di sini.
 */
export function replayIdempotentResponse(check: {
  kind: "replay";
  status: number;
  body: unknown;
}): NextResponse {
  return NextResponse.json(
    { success: true, data: check.body },
    { status: check.status }
  );
}

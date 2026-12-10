/**
 * Idempotency untuk tulis API — bot DAN web (round 2, P2).
 *
 * Asal (Fase 1 W1, 30 Nov 2026, patch v2.9.4): idempotency untuk tulis
 * API bot, karena retry bot atas POST yang sama membuat transaksi
 * KEDUA: penjualan ganda, pembayaran piutang ganda, penyesuaian
 * stok ganda.
 *
 * Round 2: helper yang sama dipakai route web non-bot
 * (POST /api/sales, /api/debts/payments, /api/stocks) dan SEMUA
 * route tulis bot (bukan hanya 6 POST). Kunci diambil dari header
 * `Idempotency-Key`, atau dari field body `idempotencyKey` (kompat
 * APK — APK mengirim keduanya).
 *
 * Cara pakai di route (setelah auth + parse body, sebelum handler):
 *
 *   const idemKey = getIdempotencyKey(request, body);
 *   const idem = idemKey
 *     ? await checkIdempotency(idemKey, "/api/bot/sales", body)
 *     : null;
 *   if (idem?.kind === "replay") return replayIdempotentResponse(idem);
 *   if (idem?.kind === "conflict")
 *     return botErr("Kunci ini sudah dipakai dengan isi yang berbeda.", 409);
 *   if (idem?.kind === "processing")
 *     return botErr("Permintaan dengan kunci ini sedang diproses.", 409);
 *   // ... handler jalan seperti biasa ...
 *   // Sesudah handler SUKSES (tepat sebelum return sukses):
 *   if (idemKey) await saveIdempotency(idemKey, "/api/bot/sales", body, 200, responseData);
 *
 * Route web memakai pasangan yang sama dengan pembungkus web:
 * replay -> `replayIdempotentWebResponse(idem)`,
 * simpan  -> `saveIdempotentWebResponse(idemKey, endpoint, body, 201, data, message)`.
 * Snapshot web menyimpan `{ data, message }` supaya replay persis
 * sama dengan `successResponse(data, message, status)` pertama.
 *
 * Aturan:
 * - Kunci diambil dari header Idempotency-Key (bot mengirim ID draf
 *   pending; APK mengirim UUID per niat transaksi), atau field body
 *   `idempotencyKey`. Header tidak ada & body tidak ada -> lanjut
 *   normal tanpa idempotency (kompatibel mundur).
 * - Kunci sama + payload sama -> kembalikan snapshot respons tersimpan
 *   (status sukses yang sama), handler TIDAK dijalankan lagi.
 * - Kunci sama + payload beda -> 409 (kunci tidak boleh dipakai ulang
 *   untuk isi lain).
 * - Kunci sama + payload sama + request pertama MASIH JALAN (baris sudah
 *   direservasi tapi belum ada snapshot) -> 409 "sedang diproses" (FIX
 *   AUDIT 7 Des 2026, WEB-SEC-01). Reservasi memakai unique
 *   [key, endpoint] — create kedua gagal P2002 dan diputuskan dari baris
 *   pemenang. Reservasi basi (> 5 menit tanpa snapshot, mis. handler
 *   crash sebelum menyimpan) boleh diambil alih retry supaya kunci
 *   tidak terkunci selamanya.
 * - Snapshot HANYA disimpan sesudah handler sukses. Validasi gagal /
 *   error server -> tidak ada snapshot, retry dengan kunci yang sama
 *   boleh jalan lagi (reservasi basi diambil alih setelah TTL).
 * - Kunci dibatasi satu endpoint (@@unique([key, endpoint])) supaya
 *   kunci yang sama di endpoint lain tidak saling mengunci.
 * - Fail-open: kalau tabel/DB bermasalah, cek/save gagal diam-diam
 *   (console.error) dan request tetap jalan seperti tanpa idempotency —
 *   idempotency tidak boleh memblokir tulis saat DB bermasalah.
 * - Catatan (trade-off reservasi): cek dipanggil route SEBELUM validasi
 *   isi, jadi request yang gagal validasi (400) meninggalkan reservasi
 *   tanpa snapshot — retry dengan kunci + isi yang sama mendapat 409
 *   "sedang diproses" sampai TTL 5 menit habis, baru kemudian lolos dan
 *   mendapat 400 yang sebenarnya. Ini diterima karena kunci bot adalah
 *   ID draf (draf baru = kunci baru), dan risiko sebaliknya — tulis
 *   ganda saat retry bersamaan — jauh lebih mahal (uang/stok ganda).
 * - TIDAK PERNAH mencatat kunci API / token di sini: yang disimpan
 *   hanya kunci idempotency + hash payload + snapshot respons
 *   (respons bot tidak pernah berisi buyPrice / password / token).
 */
import { hashIdempotencyPayload } from "@/lib/pure/idempotency-hash";
// Round 2 (P1): hash payload murni tinggal di src/lib/pure/idempotency-hash.ts
// dan diuji Vitest; modul ini mengimpor ulang & mengekspor ulangnya.
export { hashIdempotencyPayload } from "@/lib/pure/idempotency-hash";
import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { isUniqueViolation } from "@/lib/utils/stock-units";
import { successResponse } from "@/lib/utils/api";
import prisma from "@/lib/prisma";

/** Panjang kunci maksimum (kolom key TEXT, tapi dibatasi supaya header aneh ditolak lunak). */
const MAX_KEY_LENGTH = 255;

/**
 * Ambil kunci dari header Idempotency-Key, atau (round 2, P2) dari
 * field body `idempotencyKey` bila header tidak ada. Kosong / hanya
 * spasi / lebih dari 255 karakter -> null (diperlakukan seperti
 * tidak ada kunci: lanjut normal tanpa idempotency).
 */
export function getIdempotencyKey(
  request: Request,
  body?: Record<string, unknown> | null
): string | null {
  const fromHeader = request.headers.get("Idempotency-Key")?.trim();
  if (fromHeader && fromHeader.length <= MAX_KEY_LENGTH) return fromHeader;
  const fromBody =
    body && typeof body.idempotencyKey === "string"
      ? body.idempotencyKey.trim()
      : "";
  if (fromBody && fromBody.length <= MAX_KEY_LENGTH) return fromBody;
  return null;
}

export type IdempotencyCheck =
  | { kind: "proceed" }
  | { kind: "replay"; status: number; body: unknown }
  | { kind: "conflict" }
  | { kind: "processing" };

/**
 * Umur maksimum reservasi PROCESSING tanpa snapshot. Handler bot hanya
 * beberapa tulis DB (transaksi terlama dibatasi 20 detik), jadi 5 menit
 * jauh di atas waktu normal — yang melebihi itu diasumsikan crash dan
 * boleh diambil alih retry (lihat checkIdempotency).
 */
const PROCESSING_TTL_MS = 5 * 60 * 1000;

/**
 * Store idempotency (round 2, P2) — satu-satunya permukaan yang
 * dipakai check/save, supaya logikanya bisa diuji dengan fake store
 * tanpa DB (lihat src/lib/idempotency.test.ts). Default-nya adapter
 * Prisma di bawah; route produksi tidak perlu mengoper store.
 */
export type IdempotencyRow = {
  requestHash: string;
  status: number | null;
  responseJson: unknown;
  updatedAt: Date;
};

export interface IdempotencyStore {
  findUnique(args: { key: string; endpoint: string }): Promise<IdempotencyRow | null>;
  create(args: {
    key: string;
    endpoint: string;
    requestHash: string;
    status?: number;
    responseJson?: unknown;
  }): Promise<unknown>;
  updateMany(args: {
    key: string;
    endpoint: string;
    requestHash: string;
    status?: number;
    responseJson?: unknown;
  }): Promise<{ count: number }>;
  /** Hapus reservasi TANPA snapshot (dipakai LOG-307, lihat bawah). */
  deleteMany(args: {
    key: string;
    endpoint: string;
    requestHash: string;
  }): Promise<{ count: number }>;
}

const prismaIdempotencyStore: IdempotencyStore = {
  async findUnique({ key, endpoint }) {
    const row = await prisma.idempotencyKey.findUnique({
      where: { key_endpoint: { key, endpoint } },
      select: {
        requestHash: true,
        status: true,
        responseJson: true,
        updatedAt: true,
      },
    });
    return row as IdempotencyRow | null;
  },
  async create({ key, endpoint, requestHash, status, responseJson }) {
    return prisma.idempotencyKey.create({
      data: {
        key,
        endpoint,
        requestHash,
        status,
        responseJson: (responseJson ?? undefined) as Prisma.InputJsonValue | undefined,
      },
    });
  },
  async updateMany({ key, endpoint, requestHash, status, responseJson }) {
    return prisma.idempotencyKey.updateMany({
      where: { key, endpoint, requestHash },
      data: {
        ...(status !== undefined ? { status } : {}),
        ...(responseJson !== undefined
          ? { responseJson: responseJson as Prisma.InputJsonValue }
          : {}),
        // Tulis ulang hash yang sama supaya updatedAt naik (reclaim).
        requestHash,
      },
    });
  },
  async deleteMany({ key, endpoint, requestHash }) {
    return prisma.idempotencyKey.deleteMany({
      // responseJson null mentah DITOLAK tipe Prisma (JsonNullableFilter):
      // untuk "belum ada snapshot" (NULL database) harus Prisma.DbNull,
      // bukan null dan bukan JsonNull (itu nilai JSON null, beda arti).
      where: { key, endpoint, requestHash, responseJson: { equals: Prisma.DbNull } },
    });
  },
};

/**
 * Cek kunci SEBELUM handler jalan — sekaligus mereservasi kunci untuk
 * request ini (FIX AUDIT 7 Des 2026, WEB-SEC-01).
 * - Belum ada baris -> buat baris reservasi (tanpa snapshot) lalu
 *   { kind: "proceed" }. Kalau create kalah balapan (P2002), putuskan
 *   dari baris pemenang di bawah.
 * - Ada baris, hash beda -> { kind: "conflict" }.
 * - Ada baris, hash sama, snapshot tersimpan -> { kind: "replay", ... }.
 * - Ada baris, hash sama, belum ada snapshot -> request pertama masih
 *   jalan: { kind: "processing" } (route mengembalikan 409), KECUALI
 *   reservasi sudah basi (> PROCESSING_TTL_MS) — ambil alih dan
 *   { kind: "proceed" } supaya retry tidak terkunci selamanya.
 * - DB error -> "proceed" (fail-open, lihat header file).
 */
export async function checkIdempotency(
  key: string,
  endpoint: string,
  body: unknown,
  store: IdempotencyStore = prismaIdempotencyStore
): Promise<IdempotencyCheck> {
  const requestHash = hashIdempotencyPayload(body);
  try {
    const readRow = () => store.findUnique({ key, endpoint });
    let row = await readRow();
    if (!row) {
      try {
        await store.create({ key, endpoint, requestHash });
        return { kind: "proceed" };
      } catch (error) {
        if (isUniqueViolation(error)) {
          // Kalah balapan reservasi: request lain baru saja membuat
          // barisnya. Putuskan dari baris pemenang (di bawah).
          row = await readRow();
          if (!row) return { kind: "proceed" };
        } else {
          // FIX AUDIT (9 Des 2026, LOG-308): fail-open tetap dipertahankan
          // (dedupe tidak boleh memblokir tulis saat DB bermasalah), tapi
          // kegagalannya WAJIB terlihat menonjol di log — sebelumnya hanya
          // console.error biasa yang mudah tenggelam di antara log lain.
          console.error(
            "[BOT_IDEMPOTENCY_FAIL_OPEN] cek idempotency gagal karena DB — dedupe NONAKTIF untuk request ini, tulis ganda MUNGKIN terjadi:",
            endpoint,
            error
          );
          return { kind: "proceed" };
        }
      }
    }
    if (row.requestHash !== requestHash) return { kind: "conflict" };
    if (row.responseJson === null || row.responseJson === undefined) {
      const lastTouched = row.updatedAt
        ? new Date(row.updatedAt).getTime()
        : 0;
      if (Date.now() - lastTouched > PROCESSING_TTL_MS) {
        // Reservasi basi (handler sebelumnya crash sebelum menyimpan
        // snapshot): ambil alih — tulis ulang hash yang sama supaya
        // updatedAt naik, lalu jalan seperti biasa.
        try {
          await store.updateMany({ key, endpoint, requestHash });
        } catch (error) {
          console.error("[BOT_IDEMPOTENCY_CHECK_ERROR]", endpoint, error);
        }
        return { kind: "proceed" };
      }
      return { kind: "processing" };
    }
    return {
      kind: "replay",
      status: row.status ?? 200,
      body: row.responseJson,
    };
  } catch (error) {
    // FIX AUDIT (9 Des 2026, LOG-308): lihat di atas — fail-open yang
    // terlihat di log, bukan diam-diam.
    console.error(
      "[BOT_IDEMPOTENCY_FAIL_OPEN] cek idempotency gagal karena DB — dedupe NONAKTIF untuk request ini, tulis ganda MUNGKIN terjadi:",
      endpoint,
      error
    );
    return { kind: "proceed" };
  }
}

/**
 * FIX AUDIT (9 Des 2026, LOG-307) — lepas reservasi bila handler GAGAL.
 *
 * Masalah: `checkIdempotency` mereservasi kunci SEBELUM validasi isi,
 * jadi body yang gagal validasi (400) meninggalkan reservasi tanpa
 * snapshot — retry dengan kunci + isi yang sama (sudah diperbaiki)
 * mendapat 409 "sedang diproses" sampai TTL 5 menit habis.
 *
 * Hapus HANYA baris reservasi tanpa snapshot yang hash-nya cocok
 * (where `responseJson` = DbNull, alias NULL database): snapshot yang sudah
 * tersimpan tidak pernah dihapus, jadi replay tetap aman. Aman dipanggil karena semua
 * handler tulis memakai transaksi DB — gagal = tidak ada tulis yang
 * bertahan, jadi melepas kunci tidak membuka celah tulis ganda.
 * Route memanggil ini tepat saat handler mengembalikan
 * `{ success: false }`, sebelum mengembalikan 400 ke client.
 * Fail-open juga di sini: kalau hapusnya gagal, log saja.
 */
export async function releaseIdempotencyReservation(
  key: string,
  endpoint: string,
  body: unknown,
  store: IdempotencyStore = prismaIdempotencyStore
): Promise<void> {
  try {
    await store.deleteMany({
      key,
      endpoint,
      requestHash: hashIdempotencyPayload(body),
    });
  } catch (error) {
    console.error("[BOT_IDEMPOTENCY_RELEASE_ERROR]", endpoint, error);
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
  responseBody: unknown,
  store: IdempotencyStore = prismaIdempotencyStore
): Promise<void> {
  const requestHash = hashIdempotencyPayload(body);
  // Normalisasi JSON murni (lihat docstring di atas).
  let snapshot: unknown;
  try {
    snapshot = JSON.parse(JSON.stringify(responseBody));
  } catch (error) {
    console.error("[BOT_IDEMPOTENCY_SAVE_ERROR]", endpoint, error);
    return;
  }
  try {
    await store.create({
      key,
      endpoint,
      requestHash,
      status,
      responseJson: snapshot,
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      // Balapan: baris sudah dibuat request lain yang bersamaan.
      // Timpa HANYA bila hash-nya sama (isi sama) — kalau beda, kunci
      // itu memang konflik dan snapshot orang lain harus dipertahankan.
      try {
        await store.updateMany({
          key,
          endpoint,
          requestHash,
          status,
          responseJson: snapshot,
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

/**
 * Pasangan web (round 2, P2) untuk route non-bot.
 * Snapshot web menyimpan `{ data, message }` supaya replay persis
 * sama dengan `successResponse(data, message, status)` pertama.
 */
export async function saveIdempotentWebResponse(
  key: string,
  endpoint: string,
  body: unknown,
  status: number,
  data: unknown,
  message?: string,
  store: IdempotencyStore = prismaIdempotencyStore
): Promise<void> {
  await saveIdempotency(
    key,
    endpoint,
    body,
    status,
    { data, message },
    store
  );
}

/** Replay snapshot web: { success: true, data, message? } + status awal. */
export function replayIdempotentWebResponse(check: {
  kind: "replay";
  status: number;
  body: unknown;
}): NextResponse {
  const snapshot = (check.body ?? {}) as { data?: unknown; message?: string };
  return successResponse(snapshot.data, snapshot.message, check.status);
}

import { NextRequest } from "next/server";
import {
  getAuthenticatedUser,
  successResponse,
  errorResponse,
  unauthorizedResponse,
  forbiddenResponse,
  parseSearchParams,
} from "@/lib/utils/api";
import { getSales, createSale } from "@/lib/actions/sale.actions";
import {
  getIdempotencyKey,
  checkIdempotency,
  saveIdempotentWebResponse,
  replayIdempotentWebResponse,
  releaseIdempotencyReservation,
} from "@/lib/bot-idempotency";
import { hasPermission } from "@/lib/utils/role";
import { PaymentMethod, SaleStatus } from "@prisma/client";

// Ubah tanggal menjadi akhir hari itu (23:59:59.999) supaya filter tanggal
// mencakup seluruh hari yang dipilih (M-31).
function endOfDay(d: Date): Date {
  const out = new Date(d);
  out.setHours(23, 59, 59, 999);
  return out;
}

/**
 * GET /api/sales
 * Mengambil riwayat penjualan dengan filter lengkap.
 * Role: KASIR+ (semua role terautentikasi)
 * BY-DESIGN (22 Nov 2026, pentest H6): KASIR BOLEH melihat semua penjualan
 * toko — kasir butuh data itu untuk bertransaksi. Bukan kebocoran.
 */
export async function GET(request: NextRequest) {
  try {
    const session = await getAuthenticatedUser();
    if (!session) return unauthorizedResponse();
    if (!hasPermission(session, "VIEW_SALES")) return forbiddenResponse();

    const { searchParams } = new URL(request.url);
    const params = parseSearchParams(searchParams);

    // M-31: dateTo harus akhir hari (23:59:59.999), bukan tengah malam —
    // kalau tidak, filter satu hari (mis. dari APK: dateFrom = dateTo =
    // hari yang sama) hampir tidak mengembalikan apa pun.
    const dateToEnd = params.dateTo ? endOfDay(params.dateTo) : undefined;

    const result = await getSales({
      search: params.search,
      page: params.page,
      limit: params.limit,
      customerId: params.customerId,
      cashierId: params.cashierId,
      paymentMethod: params.paymentMethod as PaymentMethod | undefined,
      status: params.status as SaleStatus | undefined,
      dateFrom: params.dateFrom,
      dateTo: dateToEnd,
      sortOrder: params.sortOrder as "asc" | "desc" | undefined,
    }, session);

    if (!result.success) {
      return errorResponse(result.error || "Gagal mengambil data penjualan.", 400);
    }

    return successResponse({
      sales: result.data,
      pagination: result.pagination,
    });
  } catch (error) {
    console.error("[API_SALES_GET_ERROR]", error);
    return errorResponse("Terjadi kesalahan internal server.");
  }
}

/**
 * POST /api/sales
 * Checkout POS — Mengurangi stok, mencatat StockMovement OUT,
 * CashMovement, dan otomatis membuat CustomerDebt jika CREDIT.
 * Role: ADMIN+ (berdasarkan permission CREATE_SALE)
 */
export async function POST(request: NextRequest) {
  try {
    const session = await getAuthenticatedUser();
    if (!session) return unauthorizedResponse();
    if (!hasPermission(session, "CREATE_SALE")) return forbiddenResponse();

    const body = await request.json();

    // Round 2 (P2) — dedupe server untuk retry (APK-LOG-01): kunci dari
    // header Idempotency-Key atau field body idempotencyKey. Replay
    // tidak menjalankan createSale lagi (jadi tidak ada notifikasi
    // ganda, penjualan ganda, atau stok terpotong dua kali).
    const idemKey = getIdempotencyKey(request, body);
    const idem = idemKey
      ? await checkIdempotency(idemKey, "/api/sales", body)
      : null;
    if (idem?.kind === "replay") return replayIdempotentWebResponse(idem);
    if (idem?.kind === "conflict")
      return errorResponse(
        "Idempotency-Key ini sudah dipakai dengan isi permintaan yang berbeda.",
        409
      );
    if (idem?.kind === "processing")
      return errorResponse(
        "Permintaan dengan kunci ini sedang diproses. Coba lagi sebentar lagi.",
        409
      );

    const result = await createSale(body, session);

    if (!result.success) {
      // FIX AUDIT (9 Des 2026, LOG-307): lepas reservasi supaya retry
      // dengan kunci + isi yang sama tidak terkunci 409 selama 5 menit.
      if (idemKey) await releaseIdempotencyReservation(idemKey, "/api/sales", body);
      return errorResponse(result.error || "Gagal menyimpan transaksi.", 400);
    }

    // Notifikasi order baru sudah dikirim di dalam createSale() (sale.actions.ts).
    // Jangan panggil onNewOrder lagi di sini — dulu blok inilah yang bikin
    // 1 transaksi jadi 2 notifikasi identik (2 baris DB + 2 push per token).

    if (idemKey) {
      await saveIdempotentWebResponse(
        idemKey,
        "/api/sales",
        body,
        201,
        result.data,
        result.message
      );
    }

    return successResponse(result.data, result.message, 201);
  } catch (error) {
    console.error("[API_SALES_POST_ERROR]", error);
    return errorResponse("Terjadi kesalahan internal server.");
  }
}

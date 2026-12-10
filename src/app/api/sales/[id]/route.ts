import { NextRequest } from "next/server";
import {
  getAuthenticatedUser,
  successResponse,
  errorResponse,
  unauthorizedResponse,
  forbiddenResponse,
  notFoundResponse,
} from "@/lib/utils/api";
import { getSaleById, updateSale } from "@/lib/actions/sale.actions";
import { hasPermission } from "@/lib/utils/role";
import {
  getIdempotencyKey,
  checkIdempotency,
  saveIdempotentWebResponse,
  replayIdempotentWebResponse,
  releaseIdempotencyReservation,
} from "@/lib/bot-idempotency";

type RouteContext = { params: Promise<{ id: string }> };

/**
 * GET /api/sales/[id]
 * Detail invoice penjualan untuk preview/cetak.
 * Role: KASIR+ (VIEW_SALES)
 */
export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const session = await getAuthenticatedUser();
    if (!session) return unauthorizedResponse();
    if (!hasPermission(session, "VIEW_SALES")) return forbiddenResponse();

    const { id } = await context.params;
    const result = await getSaleById(id, session);

    if (!result.success) {
      return notFoundResponse("Invoice penjualan");
    }

    return successResponse(result.data);
  } catch (error) {
    console.error("[API_SALE_GET_ERROR]", error);
    return errorResponse("Terjadi kesalahan internal server.");
  }
}

/**
 * PUT /api/sales/[id]
 * Edit transaksi penjualan. Memerlukan validasi biometrik dari sisi client.
 * Role: ADMIN+ (EDIT_SALE).
 * FIX (22 Nov 2026): sebelumnya memakai CREATE_SALE, jadi KASIR mana pun
 * bisa mengedit transaksi penjualan apa pun. Server tidak boleh percaya
 * "biometrik" dari klien — yang dicek di sini adalah izin EDIT_SALE.
 */
export async function PUT(request: NextRequest, context: RouteContext) {
  try {
    const session = await getAuthenticatedUser();
    if (!session) return unauthorizedResponse();
    if (!hasPermission(session, "EDIT_SALE")) return forbiddenResponse();

    const { id } = await context.params;
    const body = await request.json();

    // FIX AUDIT (9 Des 2026, LOG-310): dedupe server — retry edit yang
    // sama membuat stok/kas/poin berubah dua kali (updateSale tidak
    // idempotent sendiri). Endpoint mencakup id sale.
    const idemKey = getIdempotencyKey(request, body);
    const endpoint = `/api/sales/${id}`;
    const idem = idemKey
      ? await checkIdempotency(idemKey, endpoint, body)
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

    const result = await updateSale(id, body, session);

    if (!result.success) {
      // FIX AUDIT (9 Des 2026, LOG-307): lepas reservasi (lihat /api/sales).
      if (idemKey) await releaseIdempotencyReservation(idemKey, endpoint, body);
      return errorResponse(result.error || "Gagal mengedit transaksi", 400);
    }

    if (idemKey) {
      await saveIdempotentWebResponse(
        idemKey,
        endpoint,
        body,
        200,
        result.data,
        result.message
      );
    }

    return successResponse(result.data, result.message);
  } catch (error) {
    console.error("[API_SALE_PUT_ERROR]", error);
    return errorResponse("Terjadi kesalahan internal server.");
  }
}

/**
 * PATCH /api/sales/[id]
 * Update bukti transfer/pembayaran atau catatan pada transaksi penjualan.
 * Role: ADMIN+ (EDIT_SALE).
 * FIX PENTEST (22 Nov 2026, H4): dulu hanya VIEW_SALES, jadi KASIR mana pun
 * bisa menimpa bukti bayar sale orang lain.
 */
export async function PATCH(request: NextRequest, context: RouteContext) {
  try {
    const session = await getAuthenticatedUser();
    if (!session) return unauthorizedResponse();
    if (!hasPermission(session, "EDIT_SALE")) return forbiddenResponse();

    const { id } = await context.params;
    const body = await request.json();
    const { proofUrl, notes } = body;

    const { updateSaleProof } = await import("@/lib/actions/sale.actions");
    const result = await updateSaleProof(id, proofUrl, notes, session);

    if (!result.success) {
      return errorResponse(result.error || "Gagal memperbarui bukti pembayaran", 400);
    }

    return successResponse(result.data, result.message);
  } catch (error) {
    console.error("[API_SALE_PATCH_ERROR]", error);
    return errorResponse("Terjadi kesalahan internal server.");
  }
}


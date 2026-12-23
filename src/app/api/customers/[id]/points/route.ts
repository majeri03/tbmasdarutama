import { NextRequest } from "next/server";
import {
  getAuthenticatedUser,
  successResponse,
  errorResponse,
  unauthorizedResponse,
  forbiddenResponse,
} from "@/lib/utils/api";
import { adjustCustomerPoints } from "@/lib/actions/customer.actions";
import { hasMinimumRole } from "@/lib/utils/role";
import {
  getIdempotencyKey,
  checkIdempotency,
  saveIdempotentWebResponse,
  replayIdempotentWebResponse,
  releaseIdempotencyReservation,
} from "@/lib/bot-idempotency";

// BARU 24 Nov 2026 (pisah Sales & Poin): endpoint penyesuaian manual poin
// untuk APK — sebelumnya adjustCustomerPoints hanya bisa dipanggil sebagai
// server action dari web (modal detail customer + halaman /dashboard/points).
// Logika TIDAK berubah: action yang sama, aturan yang sama.
// POST: SUPER_ADMIN saja. Customer UMUM ditolak, saldo tidak pernah < 0.

/**
 * POST /api/customers/[id]/points
 * Body: { delta: number, reason: string } — positif = tambah, negatif =
 * kurang, bukan nol; alasan wajib (minimal 3 karakter).
 * Role: SUPER_ADMIN
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getAuthenticatedUser();
    if (!session) return unauthorizedResponse();
    if (!hasMinimumRole(session, "SUPER_ADMIN")) return forbiddenResponse();

    const { id } = await params;
    const body = await request.json();
    const delta = Number(body?.delta);
    if (!Number.isInteger(delta) || delta === 0) {
      return errorResponse("Jumlah penyesuaian poin harus bilangan bulat bukan nol.", 400);
    }

    // FIX AUDIT (9 Des 2026, LOG-304): dedupe server — retry penyesuaian
    // yang sama membuat poin bertambah/berkurang dua kali. Endpoint
    // mencakup id customer supaya kunci tidak bocor antar customer.
    const idemKey = getIdempotencyKey(request, body);
    const endpoint = `/api/customers/${id}/points`;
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

    const result = await adjustCustomerPoints(id, delta, session, {
      reason: typeof body?.reason === "string" ? body.reason : undefined,
    });

    if (!result.success) {
      // FIX AUDIT (9 Des 2026, LOG-307): lepas reservasi (lihat /api/sales).
      if (idemKey) await releaseIdempotencyReservation(idemKey, endpoint, body);
      return errorResponse(result.error || "Gagal menyesuaikan poin customer.", 400);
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
    console.error("[API_CUSTOMER_POINTS_POST_ERROR]", error);
    return errorResponse("Terjadi kesalahan internal server.");
  }
}

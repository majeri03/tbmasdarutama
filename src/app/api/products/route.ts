import { NextRequest, NextResponse } from "next/server";
import {
  getAuthenticatedUser,
  successResponse,
  errorResponse,
  unauthorizedResponse,
  forbiddenResponse,
  parseSearchParams,
} from "@/lib/utils/api";
import { getProducts, createProduct } from "@/lib/actions/product.actions";
import { hasMinimumRole, hasPermission } from "@/lib/utils/role";
import {
  getIdempotencyKey,
  checkIdempotency,
  saveIdempotentWebResponse,
  replayIdempotentWebResponse,
  releaseIdempotencyReservation,
} from "@/lib/bot-idempotency";
import { scopedIdempotencyEndpoint } from "@/lib/action-idempotency";

/**
 * GET /api/products
 * Mengambil daftar produk dengan filter, search, dan pagination.
 * Role: KASIR+ (semua role terautentikasi)
 * KASIR: buyPrice otomatis 0 (ditangani oleh action)
 */
export async function GET(request: NextRequest) {
  try {
    const session = await getAuthenticatedUser();
    if (!session) return unauthorizedResponse();
    if (!hasPermission(session, "VIEW_PRODUCTS")) return forbiddenResponse();

    const { searchParams } = new URL(request.url);
    const params = parseSearchParams(searchParams);

    const result = await getProducts({
      search: params.search,
      page: params.page,
      limit: params.limit,
      categoryId: params.categoryId,
      supplierId: params.supplierId,
      isActive: params.isActive !== undefined ? params.isActive : null,
      lowStock: params.lowStock,
    }, session);

    if (!result.success) {
      return errorResponse(result.error || "Gagal mengambil data produk.", 400);
    }

    // M-25 FIX (Nov 2026): getProducts sudah menghitung pagination, tapi
    // successResponse(result.data) membuangnya — APK & klien lain hanya
    // melihat halaman pertama. Kembalikan pagination di level atas (sesuai
    // tipe ApiResponse). Bentuk data tetap array seperti sebelumnya.
    return NextResponse.json(
      { success: true, data: result.data, pagination: result.pagination },
      { status: 200 }
    );
  } catch (error) {
    console.error("[API_PRODUCTS_GET_ERROR]", error);
    return errorResponse("Terjadi kesalahan internal server.");
  }
}

/**
 * POST /api/products
 * Membuat produk baru beserta unit dan gambar dalam satu transaksi.
 * Role: ADMIN+
 */
export async function POST(request: NextRequest) {
  try {
    const session = await getAuthenticatedUser();
    if (!session) return unauthorizedResponse();
    if (!hasMinimumRole(session, "ADMIN")) return forbiddenResponse();

    const body = await request.json();

    // Pengaman klik dobel / retry: kunci idempotency per niat dari
    // klien (header Idempotency-Key atau field body idempotencyKey),
    // endpoint dibatasi per pengirim. Kiriman kedua kunci + isi sama
    // di-replay dari snapshot hasil pertama, handler tidak jalan lagi.
    const idemKey = getIdempotencyKey(request, body);
    const idemEndpoint = scopedIdempotencyEndpoint(
      "/api/products",
      session.user.id
    );
    const idem = idemKey
      ? await checkIdempotency(idemKey, idemEndpoint, body)
      : null;
    if (idem?.kind === "replay") return replayIdempotentWebResponse(idem);
    if (idem?.kind === "conflict") {
      return errorResponse(
        "Idempotency-Key ini sudah dipakai dengan isi permintaan yang berbeda.",
        409
      );
    }
    if (idem?.kind === "processing") {
      return errorResponse(
        "Permintaan dengan kunci ini sedang diproses. Coba lagi sebentar lagi.",
        409
      );
    }

    const result = await createProduct(body);

    if (!result.success) {
      if (idemKey) {
        await releaseIdempotencyReservation(idemKey, idemEndpoint, body);
      }
      return errorResponse(result.error || "Gagal membuat produk.", 400);
    }

    if (idemKey) {
      await saveIdempotentWebResponse(
        idemKey,
        idemEndpoint,
        body,
        201,
        result.data,
        result.message
      );
    }
    return successResponse(result.data, result.message, 201);
  } catch (error) {
    console.error("[API_PRODUCTS_POST_ERROR]", error);
    return errorResponse("Terjadi kesalahan internal server.");
  }
}

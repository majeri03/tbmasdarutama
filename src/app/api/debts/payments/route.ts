import { NextRequest } from "next/server";
import {
  getAuthenticatedUser,
  successResponse,
  errorResponse,
  unauthorizedResponse,
  forbiddenResponse,
  validationErrorResponse,
} from "@/lib/utils/api";
import { addCustomerDebtPayment } from "@/lib/actions/customer-debt.actions";
import { addSupplierDebtPayment } from "@/lib/actions/supplier-debt.actions";
import {
  getIdempotencyKey,
  checkIdempotency,
  saveIdempotentWebResponse,
  replayIdempotentWebResponse,
  releaseIdempotencyReservation,
} from "@/lib/bot-idempotency";
import { hasMinimumRole } from "@/lib/utils/role";

/**
 * POST /api/debts/payments
 * Pencatatan cicilan/pelunasan utang piutang.
 * Mendukung pembayaran untuk CustomerDebt maupun SupplierDebt.
 * Body harus menyertakan `type: "customer" | "supplier"` untuk membedakan.
 * Role: ADMIN+
 * 
 * Body format:
 * {
 *   type: "customer" | "supplier",
 *   debtId: string,
 *   amount: number,
 *   paymentMethod: PaymentMethod,
 *   paymentDate?: Date,
 *   notes?: string
 * }
 */
export async function POST(request: NextRequest) {
  try {
    const session = await getAuthenticatedUser();
    if (!session) return unauthorizedResponse();
    if (!hasMinimumRole(session, "ADMIN")) return forbiddenResponse();

    const body = await request.json();

    // Round 2 (P2) — dedupe server untuk retry (APK-LOG-01). Replay
    // tidak menjalankan action lagi (tidak ada pembayaran/notifikasi ganda).
    const idemKey = getIdempotencyKey(request, body);
    const idem = idemKey
      ? await checkIdempotency(idemKey, "/api/debts/payments", body)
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

    const { type, ...paymentData } = body;

    // Validasi tipe pembayaran
    // FIX AUDIT (9 Des 2026, LOG-307): validasi gagal -> lepas reservasi
    // supaya retry dengan kunci yang sama tidak terkunci 409 selama
    // 5 menit (lihat releaseIdempotencyReservation di bot-idempotency.ts).
    if (!type || !["customer", "supplier"].includes(type)) {
      if (idemKey) await releaseIdempotencyReservation(idemKey, "/api/debts/payments", body);
      return validationErrorResponse(
        'Field "type" wajib diisi dengan nilai "customer" atau "supplier".'
      );
    }

    if (!paymentData.debtId) {
      if (idemKey) await releaseIdempotencyReservation(idemKey, "/api/debts/payments", body);
      return validationErrorResponse('Field "debtId" wajib diisi.');
    }

    if (!paymentData.amount || paymentData.amount <= 0) {
      if (idemKey) await releaseIdempotencyReservation(idemKey, "/api/debts/payments", body);
      return validationErrorResponse('Field "amount" harus lebih dari 0.');
    }

    let result;

    if (type === "customer") {
      result = await addCustomerDebtPayment(paymentData, session);
    } else {
      result = await addSupplierDebtPayment(paymentData, session);
    }

    if (!result.success) {
      if (idemKey) await releaseIdempotencyReservation(idemKey, "/api/debts/payments", body);
      return errorResponse(result.error || "Gagal mencatat pembayaran.", 400);
    }

    if (idemKey) {
      await saveIdempotentWebResponse(
        idemKey,
        "/api/debts/payments",
        body,
        201,
        result.data,
        result.message
      );
    }

    // Kirim notifikasi saat cicilan/pelunasan berhasil.
    // FIX (22 Nov 2026): (1) notifikasi customer sebelumnya TIDAK PERNAH
    // terkirim — route membaca data.customerName, padahal action
    // mengembalikan data.customer.name (objek relasi). (2) Pembayaran
    // utang supplier sekarang juga ternotifikasi.
    if (result.data) {
      const data = result.data as {
        customer?: { name?: string };
        supplier?: { name?: string };
      };
      const { NotificationService } = await import("@/lib/services/notification.service");
      if (type === "customer" && data.customer?.name) {
        NotificationService.onPaymentReceived(
          data.customer.name,
          paymentData.amount,
          "customer"
        ).catch(console.error);
      } else if (type === "supplier" && data.supplier?.name) {
        NotificationService.onPaymentReceived(
          data.supplier.name,
          paymentData.amount,
          "supplier"
        ).catch(console.error);
      }
    }

    return successResponse(result.data, result.message, 201);
  } catch (error) {
    console.error("[API_DEBT_PAYMENT_POST_ERROR]", error);
    return errorResponse("Terjadi kesalahan internal server.");
  }
}

import { NextRequest } from "next/server";
import { successResponse, errorResponse } from "@/lib/utils/api";
import { verifyEmailOtpCore } from "@/lib/services/email-verification-core";

// APK OTP (24 Nov 2026): route tipis REST di atas inti OTP
// verifyEmailOtpCore (services/email-verification-core.ts).
// TIDAK ada skema OTP baru di sini: kode 6 digit, hash SHA-256,
// kedaluwarsa 15 menit, maks 5x salah, rate limit 10x/jam per IP —
// semuanya tetap di dalam verifyEmailOtpCore. Route ini PUBLIK (tanpa login),
// sama seperti halaman web /verify-email.
// Catatan: verifyEmailOtpCore memakai headers() untuk rate limit per IP;
// di dalam route handler, headers() membaca header request ini.

// SECURITY: pesan gagal sengaja generik ("Kode tidak valid atau sudah
// kedaluwarsa") supaya tidak membocorkan email mana yang terdaftar.

/**
 * POST /api/auth/verify-email
 * Body: { email: string, otp: string (6 digit) }.
 * Sukses: akun aktif + emailVerifiedAt terisi, lalu APK bisa login.
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    const email = typeof body?.email === "string" ? body.email : "";
    const otp = typeof body?.otp === "string" ? body.otp : "";

    if (!email || !otp) {
      return errorResponse("Email dan kode OTP wajib diisi.", 400);
    }

    const result = await verifyEmailOtpCore(email, otp, undefined, {
      // APK tidak bisa menyelesaikan widget Turnstile dan tidak
      // mengirim token — tanpa ini, OTP APK selalu gagal di
      // production. skipTurnstile hanya boleh diisi di sini, dari
      // server: fungsi inti tidak diekspor dari file "use server",
      // jadi klien tidak bisa mengirim parameter ini sendiri.
      // Rate limit tetap di dalam fungsi inti.
      skipTurnstile: true,
    });

    if (!result.success) {
      return errorResponse(result.error || "Kode tidak valid atau sudah kedaluwarsa", 400);
    }

    return successResponse(null, result.message);
  } catch (error) {
    console.error("[API_AUTH_VERIFY_EMAIL_ERROR]", error);
    return errorResponse("Terjadi kesalahan server saat verifikasi email.");
  }
}

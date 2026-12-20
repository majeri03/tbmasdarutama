"use server";

import prisma from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import {
  isRateLimited,
  recordRateLimitHit,
} from "@/lib/utils/rate-limit";
import { sendVerificationOtp } from "@/lib/services/email-verification.service";
import {
  verifyEmailOtpCore,
  resendVerificationOtpCore,
} from "@/lib/services/email-verification-core";

// (23 Nov 2026, OTP verifikasi email akun baru).
// Alur: SUPER_ADMIN membuat akun -> akun dibuat isActive=false + kode OTP
// 6 digit dikirim ke emailnya -> pemilik akun memasukkan kode di halaman
// publik /verify-email -> akun aktif dan bisa login.
//
// File ini hanya pembungkus publik. Logika intinya ada di
// services/email-verification-core.ts (tanpa "use server") supaya
// parameter internal seperti skipTurnstile tidak bisa dikirim klien:
// semua fungsi async yang diekspor dari file "use server" adalah
// endpoint yang bisa dipanggil langsung dengan argumen buatan.
// Pembungkus di bawah sengaja TIDAK menerima parameter penembus apa
// pun — argumen tambahan dari klien diabaikan begitu saja. Route API
// APK memanggil fungsi inti langsung dari server.

const RESEND_HOUR_WINDOW_MS = 60 * 60 * 1000;
const RESEND_HOUR_MAX = 5;

//   VERIFIKASI KODE OTP (halaman publik /verify-email)
export async function verifyEmailOtp(
  email: string,
  otp: string,
  turnstileToken?: string
) {
  return verifyEmailOtpCore(email, otp, turnstileToken);
}

//   KIRIM ULANG OTP (halaman publik /verify-email)
export async function resendVerificationOtp(
  email: string,
  turnstileToken?: string
) {
  return resendVerificationOtpCore(email, turnstileToken);
}

//   KIRIM ULANG OTP (SUPER_ADMIN, dari tabel Manajemen Akun)
export async function resendUserVerificationOtp(userId: string) {
  try {
    const currentUser = await getCurrentUser();
    if (!currentUser || currentUser.role !== "SUPER_ADMIN") {
      return { success: false, error: "Unauthorized: Hanya Super Admin yang diizinkan." };
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, isActive: true },
    });
    if (!user) {
      return { success: false, error: "User tidak ditemukan" };
    }
    if (user.isActive) {
      return { success: false, error: "Akun sudah aktif, tidak perlu kode OTP." };
    }

    const rateKey = `otp-resend-admin:${user.id}`;
    if (await isRateLimited(rateKey, RESEND_HOUR_MAX, RESEND_HOUR_WINDOW_MS)) {
      return { success: false, error: "Terlalu banyak kirim ulang kode. Coba lagi 1 jam lagi." };
    }
    await recordRateLimitHit(rateKey, RESEND_HOUR_WINDOW_MS);

    const result = await sendVerificationOtp(user.id);
    if (!result.success) {
      return { success: false, error: result.error || "Gagal mengirim kode verifikasi." };
    }
    return { success: true, message: `Kode verifikasi baru dikirim ke ${user.email}.` };
  } catch (error) {
    console.error("[RESEND_USER_VERIFICATION_OTP_ERROR]", error);
    return { success: false, error: "Gagal mengirim ulang kode verifikasi." };
  }
}

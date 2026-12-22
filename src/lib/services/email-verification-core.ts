// Inti verifikasi OTP email — SENGAJA tanpa "use server".
//
// File ini TIDAK boleh diberi "use server": semua fungsi async yang
// diekspor dari file "use server" menjadi endpoint yang bisa dipanggil
// klien langsung dengan argumen buatan. Dulu verifyEmailOtp /
// resendVerificationOtp hidup di file action dengan parameter
// `opts.skipTurnstile`, sehingga klien bisa mengirim
// { skipTurnstile: true } sendiri dan mematikan gerbang Turnstile
// (pola yang sama dengan externalSession yang sudah ditutup).
//
// Sekarang: action publik (email-verification.actions.ts) hanya
// membungkus fungsi di sini TANPA meneruskan parameter penembus apa
// pun. Jalur internal yang sah — route API APK yang memang tidak bisa
// menyelesaikan widget Turnstile — memanggil fungsi inti ini langsung
// dari server dengan skipTurnstile: true. Klien tidak punya jalan ke
// file ini.

import prisma from "@/lib/prisma";
import { timingSafeEqual } from "node:crypto";
import { headers } from "next/headers";
import { getClientIp, claimRateLimitSlot } from "@/lib/utils/rate-limit";
import {
  hashOtp,
  sendVerificationOtp,
  OTP_MAX_ATTEMPTS,
} from "@/lib/services/email-verification.service";
import {
  verifyTurnstileToken,
  TURNSTILE_ERROR_MESSAGE,
} from "@/lib/utils/turnstile";

// Pesan yang SAMA untuk email terdaftar/tidak terdaftar/sudah aktif.
const RESEND_GENERIC_MESSAGE =
  "Jika email terdaftar dan belum terverifikasi, kode baru telah dikirim ke email Anda";
// HARDENING (24 Nov 2026, anti-enumeration): SATU pesan gagal yang sama
// untuk SEMUA kegagalan verifikasi — email tidak terdaftar, akun sudah
// aktif, token kedaluwarsa, kode salah, sampai batas percobaan habis —
// supaya penyerang tidak bisa menebak email mana yang punya akun +
// token aktif.
const VERIFY_INVALID_MESSAGE = "Kode tidak valid atau sudah kedaluwarsa";

const VERIFY_IP_WINDOW_MS = 60 * 60 * 1000;
const VERIFY_IP_MAX = 10;
const RESEND_MIN_WINDOW_MS = 60 * 1000;
const RESEND_MIN_MAX = 1;
const RESEND_HOUR_WINDOW_MS = 60 * 60 * 1000;
const RESEND_HOUR_MAX = 5;

async function getRequestIp(): Promise<string> {
  try {
    return getClientIp(await headers());
  } catch {
    return "unknown";
  }
}

function otpEquals(inputHash: string, storedHash: string): boolean {
  if (inputHash.length !== storedHash.length) return false;
  return timingSafeEqual(Buffer.from(inputHash, "utf8"), Buffer.from(storedHash, "utf8"));
}

/** Bentuk client minimal untuk claimOtpAttempt (supaya bisa diuji
 *  dengan fake client tanpa DB). */
export type OtpTokenClient = {
  emailVerificationToken: {
    updateMany: (args: {
      where: { id: string; attempts: { lt: number } };
      data: { attempts: { increment: number } };
    }) => Promise<{ count: number }>;
    findUnique: (args: {
      where: { id: string };
      select: { attempts: true };
    }) => Promise<{ attempts: number } | null>;
    deleteMany: (args: { where: { id: string } }) => Promise<{ count: number }>;
  };
};

/**
 * Klaim SATU slot percobaan OTP secara ATOMIK, SEBELUM kode dibandingkan.
 *
 * Masalah lama: kode dibandingkan dulu, slot percobaan salah baru
 * diklaim sesudahnya. Klaim atomik itu hanya menghitung tebakan salah,
 * jadi dalam satu gelombang kiriman bersamaan yang jauh di atas batas,
 * tebakan yang benar tetap dievaluasi dan lolos — batas 5x tidak
 * membatasi jumlah tebakan yang benar-benar diperiksa.
 *
 * Sekarang setiap kiriman (benar atau salah) wajib mengklaim slot dulu:
 * increment hanya berhasil bila attempts masih < MAX (updateMany
 * bersyarat + cek count). Dari N kiriman bersamaan, hanya MAX yang
 * kebagian slot dan kodenya dibandingkan; sisanya "exhausted" dan
 * dijawab pesan gagal generik yang sama tanpa evaluasi kode.
 *
 * Mengembalikan "counted" (slot didapat, kode boleh dibandingkan) atau
 * "exhausted" (jatah habis). Penghapusan token saat jatah habis
 * dilakukan pemanggil setelah kode terbukti salah, supaya kode benar
 * pada slot terakhir tetap bisa mengaktifkan akun.
 */
export async function claimOtpAttempt(
  client: OtpTokenClient,
  tokenId: string,
  maxAttempts: number = OTP_MAX_ATTEMPTS
): Promise<"counted" | "exhausted"> {
  const claimed = await client.emailVerificationToken.updateMany({
    where: { id: tokenId, attempts: { lt: maxAttempts } },
    data: { attempts: { increment: 1 } },
  });
  return claimed.count > 0 ? "counted" : "exhausted";
}

/**
 * Kunci token setelah tebakan salah menghabiskan jatah: bila attempts
 * sudah mencapai MAX, token dihapus sehingga kode yang benar pun tidak
 * bisa dipakai lagi — pemilik akun harus minta kode baru.
 */
export async function lockOtpTokenIfExhausted(
  client: OtpTokenClient,
  tokenId: string,
  maxAttempts: number = OTP_MAX_ATTEMPTS
): Promise<void> {
  const current = await client.emailVerificationToken.findUnique({
    where: { id: tokenId },
    select: { attempts: true },
  });
  if (current && current.attempts >= maxAttempts) {
    await client.emailVerificationToken.deleteMany({ where: { id: tokenId } });
  }
}

export type OtpInternalOptions = {
  /**
   * HANYA untuk pemanggil server-side yang sah (route API APK).
   * Jangan pernah meneruskan nilai ini dari kiriman klien.
   */
  skipTurnstile?: boolean;
};

//   VERIFIKASI KODE OTP (halaman publik /verify-email + route API APK)
export async function verifyEmailOtpCore(
  email: string,
  otp: string,
  turnstileToken?: string,
  opts?: OtpInternalOptions
) {
  try {
    const normalizedEmail = email.toLowerCase().trim();
    const code = otp.trim();

    if (!/^\d{6}$/.test(code)) {
      return { success: false, error: "Kode verifikasi harus 6 digit angka" };
    }

    // Cek bot Turnstile SEBELUM rate limit. Perilaku fallback (kunci
    // belum diisi / production fail-closed) diatur verifyTurnstileToken
    // dan tidak diubah di sini.
    // skipTurnstile hanya dari route API APK (server-side): aplikasi
    // native tidak bisa menyelesaikan widget Turnstile dan tidak pernah
    // mengirim token. Anti-penyalahgunaan tetap jalan via rate limit
    // (10x/jam per IP + maks 5x percobaan per token).
    const ip = await getRequestIp();
    if (
      !opts?.skipTurnstile &&
      !(await verifyTurnstileToken(turnstileToken, ip))
    ) {
      return { success: false, error: TURNSTILE_ERROR_MESSAGE };
    }

    // Rate limit IP diklaim atomik (cek + catat satu langkah) supaya
    // gelombang kiriman bersamaan tidak lolos berbarengan.
    const ipKey = `otp-verify:ip:${ip}`;
    if (!(await claimRateLimitSlot(ipKey, VERIFY_IP_MAX, VERIFY_IP_WINDOW_MS))) {
      return { success: false, error: "Terlalu banyak percobaan verifikasi. Coba lagi 1 jam lagi." };
    }

    const user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true, isActive: true },
    });
    if (!user || user.isActive) {
      // Akun tidak ada / sudah aktif: pesan gagal generik yang sama.
      return { success: false, error: VERIFY_INVALID_MESSAGE };
    }

    const token = await prisma.emailVerificationToken.findFirst({
      where: { userId: user.id },
      orderBy: { createdAt: "desc" },
    });
    if (!token) {
      return { success: false, error: VERIFY_INVALID_MESSAGE };
    }

    if (token.expiresAt < new Date()) {
      await prisma.emailVerificationToken.deleteMany({ where: { id: token.id } });
      return { success: false, error: VERIFY_INVALID_MESSAGE };
    }

    // Klaim slot percobaan SEBELUM membandingkan kode — lihat
    // claimOtpAttempt. Kiriman bersamaan di atas batas berhenti di
    // sini tanpa kodenya dievaluasi.
    const slot = await claimOtpAttempt(prisma, token.id);
    if (slot === "exhausted") {
      await lockOtpTokenIfExhausted(prisma, token.id);
      return { success: false, error: VERIFY_INVALID_MESSAGE };
    }

    if (!otpEquals(hashOtp(code), token.otpHash)) {
      await lockOtpTokenIfExhausted(prisma, token.id);
      return { success: false, error: VERIFY_INVALID_MESSAGE };
    }

    // Kode cocok: hapus token (sekali pakai) + aktifkan akun, atomik
    // dalam satu transaksi. Token dihapus dulu: pemakaian kedua yang
    // bersamaan mendapat P2025 dan di-rollback, dijawab pesan generik.
    try {
      // tx bertipe Prisma.TransactionClient, tapi client belum
      // ter-generate di sandbox; setelah `npx prisma generate` di
      // laptop, anotasi any ini bisa diganti tipe aslinya.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await prisma.$transaction(async (tx: any) => {
        await tx.emailVerificationToken.delete({ where: { id: token.id } });
        await tx.user.update({
          where: { id: user.id },
          data: { isActive: true, emailVerifiedAt: new Date() },
        });
      });
    } catch {
      return { success: false, error: VERIFY_INVALID_MESSAGE };
    }

    return { success: true, message: "Email berhasil diverifikasi. Akun Anda sudah aktif — silakan login." };
  } catch (error) {
    console.error("[VERIFY_EMAIL_OTP_ERROR]", error);
    return { success: false, error: "Gagal memverifikasi email" };
  }
}

//   KIRIM ULANG OTP (halaman publik /verify-email + route API APK)
export async function resendVerificationOtpCore(
  email: string,
  turnstileToken?: string,
  opts?: OtpInternalOptions
) {
  try {
    const normalizedEmail = email.toLowerCase().trim();

    // Cek bot Turnstile SEBELUM rate limit — endpoint ini mengirim
    // email (target email-bombing). skipTurnstile hanya dari route API
    // APK (server-side); rate limit 1x/menit + 5x/jam per email tetap
    // membatasi email-bombing.
    const ip = await getRequestIp();
    if (
      !opts?.skipTurnstile &&
      !(await verifyTurnstileToken(turnstileToken, ip))
    ) {
      return { success: false, error: TURNSTILE_ERROR_MESSAGE };
    }

    // Rate limit diklaim atomik sebelum cek user supaya inbox siapa pun
    // tidak bisa dibanjiri kiriman bersamaan. Pesan penolakan sama
    // untuk semua, tidak membocorkan email terdaftar atau tidak.
    const minKey = `otp-resend-min:${normalizedEmail}`;
    if (!(await claimRateLimitSlot(minKey, RESEND_MIN_MAX, RESEND_MIN_WINDOW_MS))) {
      return { success: false, error: "Tunggu 1 menit sebelum minta kode baru." };
    }
    const hourKey = `otp-resend-hour:${ip}:${normalizedEmail}`;
    if (!(await claimRateLimitSlot(hourKey, RESEND_HOUR_MAX, RESEND_HOUR_WINDOW_MS))) {
      return { success: false, error: "Terlalu banyak permintaan kode. Coba lagi 1 jam lagi." };
    }

    const user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true, isActive: true },
    });

    // Jangan bocorkan email terdaftar atau tidak — jawabannya selalu
    // sama, dan kode hanya benar-benar dikirim kalau akunnya ada DAN
    // belum aktif. (Meniru pola requestPasswordReset.)
    if (!user || user.isActive) {
      return { success: true, message: RESEND_GENERIC_MESSAGE };
    }

    const result = await sendVerificationOtp(user.id);
    if (!result.success) {
      console.error("[OTP_RESEND_EMAIL_ERROR]", normalizedEmail, result.error);
    }

    return { success: true, message: RESEND_GENERIC_MESSAGE };
  } catch (error) {
    console.error("[RESEND_VERIFICATION_OTP_ERROR]", error);
    return { success: false, error: "Gagal mengirim ulang kode verifikasi" };
  }
}

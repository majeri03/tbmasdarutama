/**
 * Verifikasi token Cloudflare Turnstile (bot check) — hardening 24 Nov 2026.
 *
 * Dipakai HANYA oleh form web: login web, lupa password, reset password,
 * verifikasi email + kirim ulang OTP. Login mobile (APK,
 * /api/auth/login) TIDAK memakai ini — APK tidak punya widget Turnstile.
 *
 * FAIL OPEN hanya di non-production: kalau TURNSTILE_SECRET_KEY tidak
 * ada di env, verifikasi dilewati dan fungsi mengembalikan true, supaya
 * pengembangan lokal tetap jalan sampai admin memasang kuncinya. Di
 * PRODUCTION, kunci yang belum diisi berarti FAIL CLOSED (return false)
 * — FIX AUDIT 7 Des 2026, WEB-SEC-02: sebelumnya login web, lupa/reset
 * password dan OTP berjalan tanpa bot-check sama sekali bila Vercel
 * belum diisi kuncinya, diam-diam. Kalau kunci SUDAH diisi, token yang
 * kosong / tidak valid / gagal diverifikasi DITOLAK (fail closed) — bot
 * tidak bisa lolos hanya karena Cloudflare sedang bermasalah.
 *
 * Verifikasi dilakukan server-side ke
 * https://challenges.cloudflare.com/turnstile/v0/siteverify — token dari
 * browser TIDAK PERNAH dipercaya begitu saja.
 */
const TURNSTILE_VERIFY_URL =
  "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export const TURNSTILE_ERROR_MESSAGE =
  "Verifikasi keamanan gagal. Muat ulang halaman lalu coba lagi.";

export function isTurnstileConfigured(): boolean {
  return Boolean(process.env.TURNSTILE_SECRET_KEY);
}

export async function verifyTurnstileToken(
  token: string | undefined | null,
  remoteIp?: string
): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) {
    // FIX AUDIT (7 Des 2026, WEB-SEC-02): di production, kunci yang
    // belum diisi = tolak (fail closed). Fail-open hanya untuk
    // development/test supaya pengembangan lokal tidak macet.
    if (process.env.NODE_ENV === "production") {
      console.error(
        "[TURNSTILE_NOT_CONFIGURED] TURNSTILE_SECRET_KEY belum diisi di production — cek bot DITOLAK (fail closed). Pasang kunci di Vercel, lihat hardening-NOTES.md."
      );
      return false;
    }
    console.warn(
      "[TURNSTILE_NOT_CONFIGURED] TURNSTILE_SECRET_KEY belum diisi — cek bot dilewati (fail open, hanya di non-production). Pasang kunci di Vercel, lihat hardening-NOTES.md."
    );
    return true;
  }
  if (!token) return false;
  try {
    const body = new URLSearchParams({ secret, response: token });
    if (remoteIp && remoteIp !== "unknown") body.set("remoteip", remoteIp);
    const res = await fetch(TURNSTILE_VERIFY_URL, {
      method: "POST",
      body,
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
    });
    const data = (await res.json()) as {
      success?: boolean;
      "error-codes"?: string[];
    };
    if (!data.success) {
      console.warn("[TURNSTILE_FAILED]", data["error-codes"] ?? []);
      return false;
    }
    return true;
  } catch (error) {
    console.error("[TURNSTILE_VERIFY_ERROR]", error);
    return false;
  }
}

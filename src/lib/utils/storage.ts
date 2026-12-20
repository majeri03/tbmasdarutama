/**
 * storage.ts — Cloudflare R2 Helper for deleting files and extracting keys
 */

const WORKER_URL = process.env.CLOUDFLARE_WORKER_URL;

/**
 * Ekstrak key / relative filename dari URL R2
 * Contoh: https://worker.../files/proofs_delivery/123.jpg -> proofs_delivery/123.jpg
 */
export function extractR2Filename(url: string | null | undefined): string | null {
  if (!url || typeof url !== "string") return null;
  const trimmed = url.trim();
  if (!trimmed) return null;

  try {
    const parsed = new URL(trimmed);
    const pathname = parsed.pathname;
    if (pathname.startsWith("/files/")) {
      return pathname.replace("/files/", "");
    }
    return pathname.startsWith("/") ? pathname.substring(1) : pathname;
  } catch {
    return trimmed.replace(/^.*\/files\//, "");
  }
}

/**
 * Hapus file fisik dari Cloudflare R2 via Worker
 *
 * FIX AUDIT (7 Des 2026, WEB-QLT-03): fetch ke Worker dibatasi timeout
 * 30 detik (AbortController) — dulu request yang gantung bisa menahan
 * route tanpa batas. AbortError ditangkap pemanggil seperti error
 * jaringan biasa (deleteFromR2 mengembalikan false).
 */
export const WORKER_FETCH_TIMEOUT_MS = 30_000;

export async function fetchWorkerWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs: number = WORKER_FETCH_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function deleteFromR2(filenameOrUrl: string | null | undefined): Promise<boolean> {
  if (!filenameOrUrl || !WORKER_URL) return false;

  const filename = extractR2Filename(filenameOrUrl) || filenameOrUrl;

  try {
    const res = await fetchWorkerWithTimeout(`${WORKER_URL}/delete`, {
      method: "DELETE",
      headers: {
        "X-Filename": filename,
      },
    });

    if (res.ok) {
      console.log(`[R2_DELETE_SUCCESS] File ${filename} berhasil dihapus dari Cloudflare R2.`);
      return true;
    } else {
      console.warn(`[R2_DELETE_WARN] Status ${res.status} saat menghapus ${filename} dari Cloudflare R2.`);
      return false;
    }
  } catch (err) {
    console.warn(
      `[R2_DELETE_ERROR] Gagal menghapus ${filename} dari Cloudflare R2:`,
      err instanceof Error ? err.message : err
    );
    return false;
  }
}

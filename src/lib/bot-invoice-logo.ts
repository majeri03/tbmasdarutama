/**
 * Logo toko DINAMIS untuk invoice bot (gambar + PDF) — v2.9.2 logo-fix.
 *
 * Permintaan Jery 29 Nov 20:39 WITA: invoice bot harus mengikuti web
 * sepenuhnya — logo juga ikut dari pengaturan toko (StoreSetting.logoUrl),
 * jadi kalau logo/info toko diubah di web, gambar + PDF ikut berubah.
 * Sebelumnya logoUrl tidak di-load sama sekali dan PDF menulis eksplisit
 * logo tidak disisipkan.
 *
 * Cara kerja: route mengambil logo dari logoUrl SAAT REQUEST (bukan
 * saat build/deploy), lalu meneruskannya ke render gambar / PDF.
 * Helper ini TIDAK PERNAH throw — semua kegagalan (URL kosong, fetch
 * gagal, timeout, bukan gambar, terlalu besar, format tidak dikenal)
 * mengembalikan null, dan endpoint tetap jalan dengan kop teks seperti
 * sebelum ada logo. Jadi logo yang rusak/hilang TIDAK PERNAH membuat
 * invoice gagal dibuat.
 *
 * Keamanan: hanya http/https (atau data:image PNG/JPEG) yang diambil;
 * skema lain (file:, javascript:, dsb.) ditolak. Ukuran dibatasi 2 MB
 * (cek content-length DAN byte yang benar-benar diterima). Logo
 * dinormalisasi lewat sharp menjadi PNG (max sisi 400px) + dimensi
 * asli — format yang dijamin bisa dipakai <image> SVG (librsvg) dan
 * jsPDF addImage. Format sumber yang diterima: PNG, JPEG, WebP, GIF.
 */
import sharp from "sharp";

export interface BotInvoiceLogo {
  /** "data:image/png;base64,..." — siap dipakai di <image> SVG dan
   *  jsPDF addImage("PNG"). */
  dataUri: string;
  format: "PNG";
  /** Dimensi ASLI logo (dipakai untuk menjaga rasio aspek saat layout). */
  width: number;
  height: number;
}

/** Logo diambil maksimal 3 detik — lebih dari itu endpoint tidak
 *  boleh ikut lambat; fallback kop teks langsung dipakai. */
const LOGO_FETCH_TIMEOUT_MS = 3000;
/** Logo di atas 2 MB ditolak (logo toko normalnya jauh lebih kecil). */
const LOGO_MAX_BYTES = 2 * 1024 * 1024;
/** Logo di-downscale ke sisi terpanjang 400px sebelum di-embed —
 *  di gambar/PDF logo hanya tampil ~64px / ~14mm, jadi 400px sudah
 *  lebih dari cukup dan data URI tetap kecil. */
const LOGO_MAX_SIDE_PX = 400;

const SUPPORTED_FORMATS = ["jpeg", "png", "webp", "gif"];

/**
 * Ambil logo toko dari logoUrl. Mengembalikan null bila tidak ada
 * logo, pengaturan logo dimatikan (ditangani pemanggil lewat
 * store.showLogo), atau logo tidak bisa dipakai — TANPA PERNAH throw.
 */
export async function fetchStoreLogo(
  logoUrl: string | null | undefined
): Promise<BotInvoiceLogo | null> {
  try {
    const url = (logoUrl || "").trim();
    if (!url) return null;

    let buf: Buffer;

    if (url.startsWith("data:image/")) {
      // Data URI — hanya PNG/JPEG yang diterima langsung.
      const m = url.match(/^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/);
      if (!m) return null;
      buf = Buffer.from(m[2], "base64");
      if (buf.length === 0 || buf.length > LOGO_MAX_BYTES) return null;
    } else {
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        return null;
      }
      // Hanya http/https — tolak file:, javascript:, dan skema lain.
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return null;
      }
      const res = await fetch(url, {
        signal: AbortSignal.timeout(LOGO_FETCH_TIMEOUT_MS),
      });
      if (!res.ok) return null;
      const contentType = (res.headers.get("content-type") || "").toLowerCase();
      if (!contentType.startsWith("image/")) return null;
      const declared = Number(res.headers.get("content-length") || "0");
      if (declared > LOGO_MAX_BYTES) return null;
      const ab = await res.arrayBuffer();
      if (ab.byteLength === 0 || ab.byteLength > LOGO_MAX_BYTES) return null;
      buf = Buffer.from(ab);
    }

    const meta = await sharp(buf).metadata();
    if (
      !meta.format ||
      !SUPPORTED_FORMATS.includes(meta.format) ||
      !meta.width ||
      !meta.height
    ) {
      return null;
    }
    const png = await sharp(buf)
      .resize(LOGO_MAX_SIDE_PX, LOGO_MAX_SIDE_PX, {
        fit: "inside",
        withoutEnlargement: true,
      })
      .png()
      .toBuffer();
    if (png.length === 0 || png.length > LOGO_MAX_BYTES) return null;
    return {
      dataUri: "data:image/png;base64," + png.toString("base64"),
      format: "PNG",
      width: meta.width,
      height: meta.height,
    };
  } catch {
    return null;
  }
}

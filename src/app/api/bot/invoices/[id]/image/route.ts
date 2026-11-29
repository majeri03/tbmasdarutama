import { NextRequest, NextResponse } from "next/server";
import {
  requireBotRead,
  botErr,
  sanitizeBotError,
} from "@/lib/bot-auth";
import { loadBotInvoice } from "@/lib/bot-invoice-data";
import { fetchStoreLogo } from "@/lib/bot-invoice-logo";
import {
  checkInvoiceFonts,
  renderInvoicePng,
} from "@/lib/bot-invoice-image";
import {
  invoiceFilePrefix,
  resolveLayout,
  sanitizeInvoiceFilename,
} from "@/lib/bot-invoice";

type RouteContext = { params: Promise<{ id: string }> };

/**
 * GET /api/bot/invoices/[id]/image
 * Invoice sebagai GAMBAR PNG — tampil langsung di chat WhatsApp tanpa
 * download (prioritas utama v2.9.2; permintaan Jery 29 Nov 20:07
 * WITA: pengguna grup takut download file karena takut penipuan).
 *
 * - Auth: kunci bot X-Bot-Key (requireBotRead — operasi BACA, semua
 *   level 1/2/3 boleh). Rate limit 60/menit ikut authenticateBotKey.
 * - [id] = id Sale (cuid) ATAU nomor invoice (INV-20261129-0001).
 * - PNG lebar 1100px (struk 640px), dibangun sebagai SVG dari data
 *   Sale + StoreSetting yang sama dengan template invoice web, lalu
 *   di-render sharp — tanpa browser, tanpa puppeteer.
 * - Font DejaVu Sans dibundel di repo (fonts/): di Vercel tidak ada
 *   font sistem dan teks SVG akan hilang diam-diam tanpa font ini.
 *   Kalau file font tidak ada, balas 500 yang jelas — JANGAN PERNAH
 *   mengirim gambar kosong ke grup.
 * - Sukses: binary image/png (Content-Disposition inline supaya
 *   tampil langsung, bukan download). Error: JSON standar bot
 *   { success: false, error }.
 */
export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const auth = await requireBotRead(request);
    if (!auth.ok) {
      return botErr(
        auth.status === 429
          ? "Terlalu banyak permintaan. Coba lagi sebentar lagi."
          : "Kunci bot tidak valid.",
        auth.status
      );
    }

    const { id } = await context.params;
    const loaded = await loadBotInvoice(id);
    if (!loaded) {
      return botErr("Invoice tidak ditemukan.", 404);
    }

    const fonts = checkInvoiceFonts();
    if (!fonts.ok) {
      console.error(
        "[API_BOT_INVOICES_IMAGE_FONT_ERROR] File font invoice tidak ditemukan:",
        fonts.missing.join(", ")
      );
      return botErr("Gambar invoice belum bisa dibuat di server.", 500);
    }

    const png = await renderInvoicePng(
      loaded.sale,
      loaded.store,
      loaded.store.showLogo ? await fetchStoreLogo(loaded.store.logoUrl) : null
    );
    const filename =
      invoiceFilePrefix(resolveLayout(loaded.store)) +
      "-" +
      sanitizeInvoiceFilename(loaded.sale.invoiceNumber) +
      ".png";

    return new NextResponse(new Uint8Array(png), {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        "Content-Disposition": `inline; filename="${filename}"`,
        "Content-Length": String(png.length),
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    console.error("[API_BOT_INVOICES_IMAGE_GET_ERROR]", error);
    return botErr(sanitizeBotError(error), 500);
  }
}

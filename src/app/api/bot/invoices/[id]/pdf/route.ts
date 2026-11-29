import { NextRequest, NextResponse } from "next/server";
import {
  requireBotRead,
  botErr,
  sanitizeBotError,
} from "@/lib/bot-auth";
import { loadBotInvoice } from "@/lib/bot-invoice-data";
import { fetchStoreLogo } from "@/lib/bot-invoice-logo";
import { generateBotInvoicePdf } from "@/lib/bot-invoice-pdf";
import {
  invoiceFilePrefix,
  resolveLayout,
  sanitizeInvoiceFilename,
} from "@/lib/bot-invoice";

type RouteContext = { params: Promise<{ id: string }> };

/**
 * GET /api/bot/invoices/[id]/pdf
 * Invoice sebagai file PDF — PILIHAN KEDUA v2.9.2 (gambar yang utama;
 * permintaan Jery 29 Nov 20:07 WITA). Bot menawarkan ini kalau
 * pengguna minta dokumen yang bisa disimpan/dicetak.
 *
 * - Auth: kunci bot X-Bot-Key (requireBotRead — operasi BACA, semua
 *   level 1/2/3 boleh). Rate limit 60/menit ikut authenticateBotKey.
 * - [id] = id Sale (cuid) ATAU nomor invoice (INV-20261129-0001).
 * - PDF digambar ulang server-side dengan jsPDF + jspdf-autotable
 *   (keduanya sudah dependensi repo, murni JS, tanpa browser) dari
 *   data Sale + StoreSetting yang sama dengan template invoice web
 *   (layout mengikuti store.invoiceLayoutType). Teks PDF bisa
 *   dipilih (bukan gambar). Logo toko disisipkan dari
 *   StoreSetting.logoUrl bila ada dan "Tampilkan Logo" aktif
 *   (v2.9.2 logo-fix); bila tidak, kop tetap teks tebal.
 * - Sukses: binary application/pdf (Content-Disposition attachment).
 *   Error: JSON standar bot { success: false, error }.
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

    // Logo toko dinamis (v2.9.2 logo-fix): diambil dari StoreSetting.logoUrl
    // saat request; fetchStoreLogo TIDAK PERNAH throw — gagal = null dan
    // PDF tetap dibuat dengan kop teks. showLogo mati = tanpa logo.
    const pdf = generateBotInvoicePdf(
      loaded.sale,
      loaded.store,
      loaded.store.showLogo ? await fetchStoreLogo(loaded.store.logoUrl) : null
    );
    const filename =
      invoiceFilePrefix(resolveLayout(loaded.store)) +
      "-" +
      sanitizeInvoiceFilename(loaded.sale.invoiceNumber) +
      ".pdf";

    return new NextResponse(new Uint8Array(pdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Content-Length": String(pdf.length),
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    console.error("[API_BOT_INVOICES_PDF_GET_ERROR]", error);
    return botErr(sanitizeBotError(error), 500);
  }
}

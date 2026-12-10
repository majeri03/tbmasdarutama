// FIX AUDIT (9 Des 2026, LOG-506/C-017): duplikat format dihapus —
import { formatRupiah, formatTanggalWita, formatTanggalJamWita } from "@/lib/pure/format-id";

export const formatCurrency = (amount: number): string => formatRupiah(amount);

// FIX AUDIT (9 Des 2026, LOG-507): tanggal invalid -> "-" (dulu date-fns
// melempar RangeError "Invalid time value").
export const formatDate = (date: Date | string): string => formatTanggalWita(date);

export const formatDateTime = (date: Date | string): string => formatTanggalJamWita(date);

const WITA_TIME_ZONE = "Asia/Makassar";

function witaParts(date: Date): { day: string; month: string; year: string; hour: string; minute: string } {
  const parts = new Intl.DateTimeFormat("id-ID", {
    timeZone: WITA_TIME_ZONE,
    day: "2-digit",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((p) => p.type === type)?.value ?? "";
  return { day: get("day"), month: get("month"), year: get("year"), hour: get("hour"), minute: get("minute") };
}

export const getCurrentDate = (): string => {
  // FIX (25 Nov 2026, koordinator item 147): tanggal "sekarang" memakai
  // WITA — sebelumnya memakai zona lokal runtime (UTC di Vercel), jadi
  // pukul 00:xx-07:59 WITA tanggalnya masih kemarin.
  const p = witaParts(new Date());
  return `${p.day} ${p.month} ${p.year}`;
};

export const getCurrentDateTime = (): string => {
  // FIX (25 Nov 2026, koordinator item 147): stempel cetak memakai jam
  // WITA + label 'WITA' — sebelumnya jam zona lokal runtime (UTC di
  // Vercel) dengan label hardcode 'WIB'.
  const p = witaParts(new Date());
  return `${p.day} ${p.month} ${p.year}, ${p.hour}:${p.minute} WITA`;
};
import { describe, it, expect } from "vitest";
import {
  formatRupiah,
  formatTanggalWita,
  formatTanggalJamWita,
  formatTanggalSingkatWita,
  formatTanggalJamSingkatWita,
} from "./format-id";

describe("format-id (FIX AUDIT 9 Des 2026, LOG-506, LOG-507)", () => {
  it("formatRupiah: spasi biasa, tanpa desimal, dibulatkan", () => {
    expect(formatRupiah(78000)).toBe("Rp 78.000");
    expect(formatRupiah(0)).toBe("Rp 0");
    expect(formatRupiah(1500.6)).toBe("Rp 1.501");
    expect(formatRupiah(-500)).toBe("Rp -500");
    expect(formatRupiah(NaN)).toBe("Rp 0");
  });

  it("tanggal memakai WITA: 9 Des 23:00 UTC = 10 Des WITA", () => {
    const d = new Date("2026-12-09T23:00:00.000Z");
    expect(formatTanggalWita(d)).toBe("10 Desember 2026");
    expect(formatTanggalSingkatWita(d)).toBe("10/12/2026");
    expect(formatTanggalJamWita(d)).toContain("10 Des 2026");
  });

  it("tanggal invalid -> '-'; bukan RangeError", () => {
    expect(formatTanggalWita("bukan-tanggal")).toBe("-");
    expect(formatTanggalWita(new Date("invalid"))).toBe("-");
    expect(formatTanggalJamWita("")).toBe("-");
    expect(formatTanggalSingkatWita("2026-13-40")).toBe("-");
  });
});

describe("formatTanggalJamSingkatWita (LOG-703)", () => {
  it("tanggal struk WITA, bukan UTC — 01:00 WITA tetap tanggal yang sama", () => {
    // 2026-12-09 01:00 WITA = 2026-12-08 17:00 UTC. Kalau pakai zona
    // lokal server (UTC di Vercel), tanggalnya mundur ke 08/12.
    expect(formatTanggalJamSingkatWita(new Date("2026-12-08T17:00:00Z"))).toBe(
      "09/12/2026 01:00"
    );
  });
  it("tanggal invalid -> '-'", () => {
    expect(formatTanggalJamSingkatWita("bukan-tanggal")).toBe("-");
  });
});

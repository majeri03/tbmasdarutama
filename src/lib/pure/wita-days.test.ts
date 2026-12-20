import { describe, it, expect } from "vitest";
import {
  witaDayNumber,
  witaDayStartUtc,
  witaTomorrowStartUtc,
  creditDueDate,
  witaYearRangeUtc,
} from "./wita-days";

describe("wita-days (FIX AUDIT 9 Des 2026, LOG-403)", () => {
  it("witaDayNumber: dua jam berbeda di hari WITA yang sama = nomor sama", () => {
    // 10 Des 2026 07:00 WITA = 9 Des 23:00 UTC; 10 Des 14:32 WITA = 10 Des 06:32 UTC.
    const early = new Date("2026-12-09T23:00:00.000Z");
    const late = new Date("2026-12-10T06:32:00.000Z");
    expect(witaDayNumber(early)).toBe(witaDayNumber(late));
    // Hari WITA berikutnya beda nomor.
    expect(witaDayNumber(new Date("2026-12-10T16:00:00.000Z"))).toBe(
      witaDayNumber(early) + 1
    );
  });

  it("witaDayStartUtc: awal hari WITA = 16:00 UTC hari sebelumnya", () => {
    const start = witaDayStartUtc(new Date("2026-12-10T06:32:00.000Z"));
    expect(start.toISOString()).toBe("2026-12-09T16:00:00.000Z");
  });

  it("witaTomorrowStartUtc: awal hari WITA berikutnya", () => {
    const start = witaTomorrowStartUtc(new Date("2026-12-10T06:32:00.000Z"));
    expect(start.toISOString()).toBe("2026-12-10T16:00:00.000Z");
  });

  it("creditDueDate: 30 hari dari 9 Des 14:00 WITA = awal hari 8 Jan WITA", () => {
    const due = creditDueDate(new Date("2026-12-09T06:00:00.000Z"), 30);
    // 8 Jan 2027 00:00 WITA = 7 Jan 16:00 UTC.
    expect(due.toISOString()).toBe("2027-01-07T16:00:00.000Z");
  });

  it("utang jatuh tempo hari ini (WITA) sudah < batas besok, kemarin juga", () => {
    // Cron jalan 10 Des 08:00 WITA (10 Des 00:00 UTC).
    const now = new Date("2026-12-10T00:00:00.000Z");
    const cutoff = witaTomorrowStartUtc(now);
    // Due 10 Des 00:00 WITA (dibuat 10 Nov sebelum 08:00) dan
    // due 10 Des 14:32 WITA (dibuat 10 Nov siang) — keduanya harus
    // dianggap jatuh tempo pada 10 Des (LOG-403: dulu yang kedua lolos).
    const dueEarly = new Date("2026-12-09T16:00:00.000Z");
    const dueLate = new Date("2026-12-10T06:32:00.000Z");
    expect(dueEarly.getTime()).toBeLessThan(cutoff.getTime());
    expect(dueLate.getTime()).toBeLessThan(cutoff.getTime());
    // Due besok (11 Des) belum jatuh tempo.
    const dueTomorrow = new Date("2026-12-10T16:00:00.000Z");
    expect(dueTomorrow.getTime()).not.toBeLessThan(cutoff.getTime());
  });
});

describe("witaYearRangeUtc", () => {
  it("tahun 2026 WITA = 31 Des 2025 16:00 UTC s.d. 31 Des 2026 16:00 UTC", () => {
    const { start, end } = witaYearRangeUtc(2026);
    expect(start.toISOString()).toBe("2025-12-31T16:00:00.000Z");
    expect(end.toISOString()).toBe("2026-12-31T16:00:00.000Z");
  });
});

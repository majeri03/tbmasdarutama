import { describe, expect, it } from "vitest";
import {
  ACTIVE_DEBT_STATUSES,
  OMZET_SALE_STATUSES,
  bucketSalesByWitaDay,
  isActiveDebtStatus,
  isOmzetSaleStatus,
  isOverdueDebt,
  isSaleStatusName,
  overdueDueDateCutoff,
  reportRowsRange,
  witaDayKey,
  witaLastDaysWindow,
  witaMonthStartUtc,
  witaTodayWindow,
} from "./report-dashboard-definitions";

describe("definisi omzet laporan/dashboard", () => {
  it("hanya COMPLETED yang masuk omzet", () => {
    expect(OMZET_SALE_STATUSES).toEqual(["COMPLETED"]);
    expect(isOmzetSaleStatus("COMPLETED")).toBe(true);
  });

  it("PENDING (kredit belum lunas), RETURN, dan CANCELLED tidak masuk omzet", () => {
    expect(isOmzetSaleStatus("PENDING")).toBe(false);
    expect(isOmzetSaleStatus("RETURN")).toBe(false);
    expect(isOmzetSaleStatus("CANCELLED")).toBe(false);
  });

  it("status tidak dikenal ditolak, bukan di-cast ke enum", () => {
    expect(isSaleStatusName("COMPLETED")).toBe(true);
    expect(isSaleStatusName("completed")).toBe(false);
    expect(isSaleStatusName("SELESAI")).toBe(false);
  });
});

describe("definisi piutang aktif", () => {
  it("UNPAID, PARTIAL, dan OVERDUE semuanya piutang aktif", () => {
    expect(ACTIVE_DEBT_STATUSES).toEqual(["UNPAID", "PARTIAL", "OVERDUE"]);
    expect(isActiveDebtStatus("OVERDUE")).toBe(true);
    expect(isActiveDebtStatus("PAID")).toBe(false);
  });
});

describe("definisi jatuh tempo (overdue)", () => {
  // 20 Des 2026 10:00 WITA = 02:00 UTC.
  const now = new Date("2026-12-20T02:00:00.000Z");

  it("batasnya awal hari WITA berikutnya, sama seperti cron", () => {
    // Awal 21 Des WITA = 20 Des 16:00 UTC.
    expect(overdueDueDateCutoff(now).toISOString()).toBe(
      "2026-12-20T16:00:00.000Z"
    );
  });

  it("status OVERDUE tetap terhitung jatuh tempo (tidak hilang)", () => {
    expect(
      isOverdueDebt(
        {
          status: "OVERDUE",
          dueDate: new Date("2026-12-01T00:00:00.000Z"),
          remainingDebt: 500000,
        },
        now
      )
    ).toBe(true);
  });

  it("UNPAID/PARTIAL yang jatuh tempo hari ini sudah terhitung, walau belum di-flip cron", () => {
    // Jatuh tempo 20 Des 00:00 WITA = 19 Des 16:00 UTC.
    const dueToday = new Date("2026-12-19T16:00:00.000Z");
    expect(
      isOverdueDebt(
        { status: "UNPAID", dueDate: dueToday, remainingDebt: 1000 },
        now
      )
    ).toBe(true);
    expect(
      isOverdueDebt(
        { status: "PARTIAL", dueDate: dueToday, remainingDebt: 1000 },
        now
      )
    ).toBe(true);
  });

  it("baru lewat 1 hari sudah jatuh tempo — bukan menunggu 14 hari", () => {
    expect(
      isOverdueDebt(
        {
          status: "UNPAID",
          dueDate: new Date("2026-12-18T16:00:00.000Z"),
          remainingDebt: 1000,
        },
        now
      )
    ).toBe(true);
  });

  it("belum jatuh tempo, sudah lunas, dan sisa 0 tidak terhitung", () => {
    // Jatuh tempo besok 21 Des WITA.
    expect(
      isOverdueDebt(
        {
          status: "UNPAID",
          dueDate: new Date("2026-12-20T16:00:00.000Z"),
          remainingDebt: 1000,
        },
        now
      )
    ).toBe(false);
    expect(
      isOverdueDebt(
        {
          status: "PAID",
          dueDate: new Date("2026-12-01T00:00:00.000Z"),
          remainingDebt: 0,
        },
        now
      )
    ).toBe(false);
    expect(
      isOverdueDebt(
        {
          status: "OVERDUE",
          dueDate: new Date("2026-12-01T00:00:00.000Z"),
          remainingDebt: 0,
        },
        now
      )
    ).toBe(false);
  });
});

describe("jendela hari WITA", () => {
  it("hari ini WITA mulai 16:00 UTC hari sebelumnya", () => {
    // 20 Des 2026 00:30 WITA = 19 Des 16:30 UTC — masih 19 Des di UTC.
    const now = new Date("2026-12-19T16:30:00.000Z");
    const { start, end } = witaTodayWindow(now);
    expect(start.toISOString()).toBe("2026-12-19T16:00:00.000Z");
    expect(end.toISOString()).toBe("2026-12-20T16:00:00.000Z");
    expect(witaDayKey(now)).toBe("2026-12-20");
  });

  it("30 hari terakhir = 30 hari kalender WITA termasuk hari ini", () => {
    const now = new Date("2026-12-20T02:00:00.000Z"); // 20 Des 10:00 WITA
    const { start, end } = witaLastDaysWindow(30, now);
    // 21 Nov 00:00 WITA s.d. 21 Des 00:00 WITA.
    expect(start.toISOString()).toBe("2026-11-20T16:00:00.000Z");
    expect(end.toISOString()).toBe("2026-12-20T16:00:00.000Z");
  });

  it("awal bulan WITA bukan awal bulan zona server", () => {
    // 1 Des 2026 00:30 WITA = 30 Nov 16:30 UTC.
    const now = new Date("2026-11-30T16:30:00.000Z");
    expect(witaMonthStartUtc(now).toISOString()).toBe(
      "2026-11-30T16:00:00.000Z"
    );
  });
});

describe("grafik 7 hari WITA", () => {
  it("penjualan 00:30 WITA masuk hari WITA-nya, bukan hari UTC sebelumnya", () => {
    const now = new Date("2026-12-20T02:00:00.000Z"); // 20 Des 10:00 WITA
    const chart = bucketSalesByWitaDay(
      [
        // 20 Des 00:30 WITA.
        { saleDate: new Date("2026-12-19T16:30:00.000Z"), grandTotal: 100000 },
        // 19 Des 23:30 WITA.
        { saleDate: new Date("2026-12-19T15:30:00.000Z"), grandTotal: 50000 },
      ],
      7,
      now
    );
    expect(chart).toHaveLength(7);
    expect(chart[6]).toEqual({ date: "2026-12-20", total: 100000 });
    expect(chart[5]).toEqual({ date: "2026-12-19", total: 50000 });
    expect(chart[0]).toEqual({ date: "2026-12-14", total: 0 });
  });
});

describe("rentang baris laporan (anti terpotong diam-diam)", () => {
  it("109 produk, halaman 1 isi 50 = sebagian, wajib ada peringatan", () => {
    expect(reportRowsRange({ page: 1, pageSize: 50, shown: 50, total: 109 })).toEqual({
      from: 1,
      to: 50,
      total: 109,
      isPartial: true,
    });
  });

  it("halaman terakhir menunjukkan rentang yang benar", () => {
    expect(reportRowsRange({ page: 3, pageSize: 50, shown: 9, total: 109 })).toEqual({
      from: 101,
      to: 109,
      total: 109,
      isPartial: true,
    });
  });

  it("semua baris tampil = bukan sebagian", () => {
    expect(reportRowsRange({ page: 1, pageSize: 50, shown: 8, total: 8 })).toEqual({
      from: 1,
      to: 8,
      total: 8,
      isPartial: false,
    });
    expect(reportRowsRange({ page: 1, pageSize: 50, shown: 0, total: 0 })).toEqual({
      from: 0,
      to: 0,
      total: 0,
      isPartial: false,
    });
  });
});

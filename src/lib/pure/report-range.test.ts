import { describe, it, expect } from "vitest";
import {
  resolveReportDateRange,
  resolvePagination,
  REPORT_DEFAULT_RANGE_DAYS,
} from "./report-range";

const NOW = new Date("2026-12-07T12:00:00+08:00");

describe("resolveReportDateRange (WEB-PERF-01)", () => {
  it("tanpa rentang -> 90 hari terakhir sampai sekarang", () => {
    const r = resolveReportDateRange({ now: NOW });
    expect(r.dateTo).toEqual(NOW);
    expect(r.dateFrom.getTime()).toBe(
      NOW.getTime() - REPORT_DEFAULT_RANGE_DAYS * 24 * 60 * 60 * 1000
    );
  });
  it("rentang eksplisit dipertahankan", () => {
    const from = new Date("2026-01-01T00:00:00+08:00");
    const to = new Date("2026-01-31T00:00:00+08:00");
    expect(resolveReportDateRange({ dateFrom: from, dateTo: to, now: NOW })).toEqual({
      dateFrom: from,
      dateTo: to,
    });
  });
  it("hanya dateTo -> from = to - 90 hari; hanya dateFrom -> to = sekarang", () => {
    const to = new Date("2026-06-01T00:00:00+08:00");
    const r1 = resolveReportDateRange({ dateTo: to, now: NOW });
    expect(r1.dateFrom.getTime()).toBe(
      to.getTime() - REPORT_DEFAULT_RANGE_DAYS * 24 * 60 * 60 * 1000
    );
    const from = new Date("2026-06-01T00:00:00+08:00");
    expect(
      resolveReportDateRange({ dateFrom: from, now: NOW }).dateTo
    ).toEqual(NOW);
  });
  it("rentang terbalik ditukar", () => {
    const from = new Date("2026-02-01T00:00:00+08:00");
    const to = new Date("2026-01-01T00:00:00+08:00");
    const r = resolveReportDateRange({ dateFrom: from, dateTo: to, now: NOW });
    expect(r.dateFrom).toEqual(to);
    expect(r.dateTo).toEqual(from);
  });
});

describe("resolvePagination", () => {
  it("default page 1, 50 baris", () => {
    expect(resolvePagination({})).toEqual({
      page: 1,
      pageSize: 50,
      skip: 0,
      take: 50,
    });
  });
  it("page 3 x 25 -> skip 50", () => {
    expect(resolvePagination({ page: 3, pageSize: 25 })).toEqual({
      page: 3,
      pageSize: 25,
      skip: 50,
      take: 25,
    });
  });
  it("pageSize dijepit 1..200; page minimal 1; 0/NaN -> default 50", () => {
    expect(resolvePagination({ page: 0, pageSize: 9999 }).pageSize).toBe(200);
    expect(resolvePagination({ page: -2, pageSize: 0 })).toEqual({
      page: 1,
      pageSize: 50,
      skip: 0,
      take: 50,
    });
    expect(resolvePagination({ page: 1, pageSize: -5 }).pageSize).toBe(1);
  });
});

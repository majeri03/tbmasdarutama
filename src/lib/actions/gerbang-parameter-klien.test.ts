import { describe, it, expect, vi, beforeEach } from "vitest";

// Regresi: parameter kiriman klien tidak boleh melewati gerbang sesi.
// - updateAllOverdueDebts({ force: true }) dulu bisa dipanggil tanpa
//   login langsung ke server action. Sekarang action tidak menerima
//   parameter penembus; inti tanpa gerbang hanya dipanggil route cron
//   dari server sesudah autentikasi cron secret / ADMIN+.
// - getAllowedPagesForRole(role) dulu menerima role dari pemanggil.
//   Sekarang role dibaca dari sesi terverifikasi server.

const state = vi.hoisted(() => ({
  session: null as null | { user: { id: string; role: string } },
  flipCalls: 0,
  pageAccessWhere: null as null | { role?: string },
}));

vi.mock("@/lib/prisma", () => ({
  default: {
    pageAccess: {
      count: vi.fn(async () => 1),
      createMany: vi.fn(async () => ({ count: 0 })),
      findMany: vi.fn(async (args: { where?: { role?: string } }) => {
        state.pageAccessWhere = args.where ?? null;
        return [{ pageKey: "pos" }];
      }),
    },
  },
}));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => state.session) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@prisma/client", () => ({
  DebtStatus: { UNPAID: "UNPAID", PARTIAL: "PARTIAL", OVERDUE: "OVERDUE", PAID: "PAID" },
  Prisma: {},
  Role: { SUPER_ADMIN: "SUPER_ADMIN", ADMIN: "ADMIN", KASIR: "KASIR" },
}));
vi.mock("@/lib/utils/api", () => ({
  resolveActionSession: vi.fn(async () => state.session),
}));
vi.mock("@/lib/validations/customer-debt.schema", () => ({
  addPaymentSchema: {},
}));
vi.mock("@/lib/utils/role", () => {
  const rank = (role?: string) =>
    role === "SUPER_ADMIN" ? 3 : role === "ADMIN" ? 2 : role === "KASIR" ? 1 : 0;
  return {
    requirePermission: vi.fn(),
    requireMinimumRole: vi.fn(),
    hasMinimumRole: (
      session: { user?: { role?: string } } | null,
      min: string
    ) => !!session?.user?.role && rank(session.user.role) >= rank(min),
  };
});
vi.mock("@/lib/utils/stock-units", () => ({
  withUniqueRetry: vi.fn(),
  recordDebtPaymentCash: vi.fn(),
  awardSettledCreditPoints: vi.fn(),
}));
vi.mock("@/lib/services/overdue-debts.service", () => ({
  flipAllOverdueDebts: vi.fn(async () => {
    state.flipCalls += 1;
    return { success: true, message: "Overdue debts updated", count: 3 };
  }),
}));
vi.mock("@/lib/constants/page-access", () => ({
  PAGE_KEYS: [{ key: "pos" }, { key: "reports" }],
}));

import { updateAllOverdueDebts } from "./customer-debt.actions";
import { getAllowedPagesForRole } from "./page-access.actions";

beforeEach(() => {
  state.session = null;
  state.flipCalls = 0;
  state.pageAccessWhere = null;
});

describe("updateAllOverdueDebts: force dari klien tidak melewati gerbang", () => {
  it("tanpa login + { force: true } -> dilewati, inti tidak jalan", async () => {
    const res = await (
      updateAllOverdueDebts as (...args: unknown[]) => Promise<{
        success: boolean;
        skipped?: boolean;
      }>
    )({ force: true });
    expect(res.skipped).toBe(true);
    expect(state.flipCalls).toBe(0);
  });

  it("KASIR + { force: true } -> tetap dilewati", async () => {
    state.session = { user: { id: "u1", role: "KASIR" } };
    const res = await (
      updateAllOverdueDebts as (...args: unknown[]) => Promise<{
        success: boolean;
        skipped?: boolean;
      }>
    )({ force: true });
    expect(res.skipped).toBe(true);
    expect(state.flipCalls).toBe(0);
  });

  it("ADMIN -> inti jalan", async () => {
    state.session = { user: { id: "u2", role: "ADMIN" } };
    const res = await updateAllOverdueDebts();
    expect(res.success).toBe(true);
    expect(state.flipCalls).toBe(1);
  });
});

describe("getAllowedPagesForRole: role dari sesi, bukan parameter klien", () => {
  it("tanpa login + argumen SUPER_ADMIN -> daftar kosong", async () => {
    const pages = await (
      getAllowedPagesForRole as (...args: unknown[]) => Promise<string[]>
    )("SUPER_ADMIN");
    expect(pages).toEqual([]);
  });

  it("KASIR + argumen SUPER_ADMIN -> tetap halaman KASIR", async () => {
    state.session = { user: { id: "u1", role: "KASIR" } };
    const pages = await (
      getAllowedPagesForRole as (...args: unknown[]) => Promise<string[]>
    )("SUPER_ADMIN");
    expect(pages).toEqual(["pos"]);
    expect(state.pageAccessWhere?.role).toBe("KASIR");
  });

  it("SUPER_ADMIN dari sesi -> semua halaman", async () => {
    state.session = { user: { id: "u3", role: "SUPER_ADMIN" } };
    const pages = await getAllowedPagesForRole();
    expect(pages).toEqual(["pos", "reports"]);
  });
});

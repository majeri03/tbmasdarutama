import { describe, it, expect, vi, beforeEach } from "vitest";

// Jalur mobile (APK) masuk lewat header Authorization: Bearer, bukan
// cookie sesi web. Action produk/kategori/satuan/stok dulu membaca
// sesi lewat auth() saja, jadi izinnya bergantung pada fallback
// Bearer di dalam auth() yang tidak teruji. Sekarang action-action
// itu memakai resolveActionSession() — jalur resmi yang sama dengan
// penjualan/DO/pembelian: cookie web ATAU Bearer mobile terverifikasi,
// lalu gerbang izin role yang sama seperti web.
//
// Tes ini mengunci perilaku itu tanpa DB: sesi Bearer ADMIN boleh
// menulis, Bearer KASIR hanya boleh membaca (buyPrice tetap 0),
// tanpa token ditolak, dan sesi web-saja (untuk matriks Akses
// Halaman) tidak menganggap permintaan Bearer sebagai sesi web.
const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  headers: vi.fn(),
  verifyMobileToken: vi.fn(),
  categoryFindUnique: vi.fn(),
  categoryCreate: vi.fn(),
  unitFindUnique: vi.fn(),
  unitCreate: vi.fn(),
  productFindMany: vi.fn(),
  productCount: vi.fn(),
}));

vi.mock("@prisma/client", () => ({}));
vi.mock("next-auth", () => ({}));
vi.mock("next/server", () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({
      body,
      status: init?.status ?? 200,
    }),
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: (...args: unknown[]) => mocks.auth(...args) }));
vi.mock("next/headers", () => ({
  headers: (...args: unknown[]) => mocks.headers(...args),
}));
vi.mock("@/lib/utils/jwt", () => ({
  verifyMobileToken: (...args: unknown[]) => mocks.verifyMobileToken(...args),
}));
vi.mock("@/lib/utils/r2-tracking", () => ({
  confirmR2Files: vi.fn(),
  deleteR2FileByUrl: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({
  default: {
    category: {
      findUnique: (...args: unknown[]) => mocks.categoryFindUnique(...args),
      create: (...args: unknown[]) => mocks.categoryCreate(...args),
    },
    unit: {
      findUnique: (...args: unknown[]) => mocks.unitFindUnique(...args),
      create: (...args: unknown[]) => mocks.unitCreate(...args),
    },
    product: {
      findMany: (...args: unknown[]) => mocks.productFindMany(...args),
      count: (...args: unknown[]) => mocks.productCount(...args),
      fields: { minStock: {} },
    },
  },
}));

import { createCategory, getCategoryById } from "./category.actions";
import { createUnit, getUnitById } from "./unit.actions";
import { createProduct, getProducts } from "./product.actions";
import { getWebCookieSession, resolveActionSession } from "@/lib/utils/api";
import { hasPermission } from "@/lib/utils/role";

function headersWith(map: Record<string, string>) {
  return { get: (name: string) => map[name.toLowerCase()] ?? null };
}

// Simulasikan permintaan APK: tidak ada cookie web (auth() null),
// hanya Bearer yang terverifikasi sebagai role tertentu.
function asBearer(role: "SUPER_ADMIN" | "ADMIN" | "KASIR") {
  mocks.auth.mockResolvedValue(null);
  mocks.headers.mockResolvedValue(
    headersWith({ authorization: "Bearer token-mobile" })
  );
  mocks.verifyMobileToken.mockResolvedValue({
    id: `${role.toLowerCase()}-1`,
    email: `${role.toLowerCase()}@toko.id`,
    name: role,
    role,
    avatarUrl: null,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.headers.mockResolvedValue(headersWith({}));
  mocks.auth.mockResolvedValue(null);
  mocks.verifyMobileToken.mockResolvedValue(null);
});

describe("API mobile Bearer: kategori & satuan", () => {
  it("Bearer ADMIN boleh membuat kategori", async () => {
    asBearer("ADMIN");
    mocks.categoryFindUnique.mockResolvedValue(null);
    mocks.categoryCreate.mockResolvedValue({ id: "kat-1", name: "Semen" });

    const result = await createCategory({ name: "Semen", description: null });

    expect(result.success).toBe(true);
    expect(mocks.categoryCreate).toHaveBeenCalledTimes(1);
  });

  it("Bearer KASIR ditolak membuat kategori (tidak dapat hak tulis baru)", async () => {
    asBearer("KASIR");

    const result = await createCategory({ name: "Semen", description: null });

    expect(result.success).toBe(false);
    expect(mocks.categoryCreate).not.toHaveBeenCalled();
  });

  it("tanpa token sama sekali ditolak membuat kategori", async () => {
    const result = await createCategory({ name: "Semen", description: null });

    expect(result.success).toBe(false);
    expect(mocks.categoryCreate).not.toHaveBeenCalled();
  });

  it("Bearer ADMIN boleh membuat satuan", async () => {
    asBearer("ADMIN");
    mocks.unitFindUnique.mockResolvedValue(null);
    mocks.unitCreate.mockResolvedValue({ id: "sat-1", name: "SAK" });

    const result = await createUnit({ name: "Sak", description: null });

    expect(result.success).toBe(true);
    expect(mocks.unitCreate).toHaveBeenCalledTimes(1);
  });

  it("Bearer KASIR ditolak membuat satuan", async () => {
    asBearer("KASIR");

    await expect(createUnit({ name: "Sak", description: null })).rejects.toThrow(
      /Unauthorized/
    );
    expect(mocks.unitCreate).not.toHaveBeenCalled();
  });

  it("Bearer KASIR boleh membaca detail kategori & satuan (izin baca sama dengan daftar)", async () => {
    asBearer("KASIR");
    mocks.categoryFindUnique.mockResolvedValue({
      id: "kat-1",
      name: "Semen",
      subCategories: [],
      _count: { subCategories: 0, products: 0 },
    });
    mocks.unitFindUnique.mockResolvedValue({
      id: "sat-1",
      name: "SAK",
      _count: { productUnits: 0 },
    });

    await expect(getCategoryById("kat-1")).resolves.toMatchObject({
      success: true,
    });
    await expect(getUnitById("sat-1")).resolves.toMatchObject({
      success: true,
    });
  });
});

describe("API mobile Bearer: produk & gerbang izin tulis", () => {
  it("Bearer KASIR membaca produk dengan buyPrice tetap 0", async () => {
    asBearer("KASIR");
    mocks.productFindMany.mockResolvedValue([
      {
        id: "prod-1",
        name: "Semen Tonasa",
        productUnits: [
          {
            id: "pu-1",
            conversionValue: 1,
            buyPrice: 50000,
            sellPrice: 60000,
            unit: { id: "sat-1", name: "SAK" },
          },
        ],
        productImages: [],
      },
    ]);
    mocks.productCount.mockResolvedValue(1);

    const result = await getProducts({ page: 1, limit: 10 });

    expect(result.success).toBe(true);
    expect(result.data?.[0].productUnits[0].buyPrice).toBe(0);
    expect(result.data?.[0].productUnits[0].sellPrice).toBe(60000);
  });

  it("izin tulis produk/bulk/adjust stok: ADMIN boleh, KASIR tidak", async () => {
    asBearer("ADMIN");
    const admin = await resolveActionSession();
    expect(hasPermission(admin, "CREATE_PRODUCT")).toBe(true);
    expect(hasPermission(admin, "EDIT_PRODUCT")).toBe(true);
    expect(hasPermission(admin, "DELETE_PRODUCT")).toBe(true);
    expect(hasPermission(admin, "MANAGE_CATEGORIES")).toBe(true);
    expect(hasPermission(admin, "MANAGE_UNITS")).toBe(true);
    expect(hasPermission(admin, "ADJUST_STOCK")).toBe(true);

    asBearer("KASIR");
    const kasir = await resolveActionSession();
    expect(hasPermission(kasir, "CREATE_PRODUCT")).toBe(false);
    expect(hasPermission(kasir, "EDIT_PRODUCT")).toBe(false);
    expect(hasPermission(kasir, "DELETE_PRODUCT")).toBe(false);
    expect(hasPermission(kasir, "MANAGE_CATEGORIES")).toBe(false);
    expect(hasPermission(kasir, "MANAGE_UNITS")).toBe(false);
    expect(hasPermission(kasir, "ADJUST_STOCK")).toBe(false);
    // Izin baca kasir tidak berubah.
    expect(hasPermission(kasir, "VIEW_PRODUCTS")).toBe(true);
    expect(hasPermission(kasir, "VIEW_CATEGORIES")).toBe(true);
    expect(hasPermission(kasir, "VIEW_UNITS")).toBe(true);
    expect(hasPermission(kasir, "VIEW_STOCK")).toBe(true);
  });

  it("wrapper idempotency produk: tanpa sesi ditolak, sesi KASIR ditolak izinnya", async () => {
    // Wrapper createProduct (pengaman klik dobel) membaca sesi lewat
    // auth() yang punya fallback Bearer; gerbang izinnya tetap
    // CREATE_PRODUCT, jadi kasir tidak dapat hak tulis baru lewat
    // jalur idempotency. createProductOnce di dalamnya tetap
    // resolveActionSession() + cek izin yang sama.
    const data = { name: "Semen" } as Parameters<typeof createProduct>[0];

    mocks.auth.mockResolvedValue(null);
    await expect(
      createProduct(data, { idempotencyKey: "kunci-1" })
    ).resolves.toMatchObject({ success: false, error: "Unauthorized" });

    mocks.auth.mockResolvedValue({
      user: { id: "kasir-1", email: "kasir@toko.id", name: "KASIR", role: "KASIR" },
    });
    const kasirResult = await createProduct(data, {
      idempotencyKey: "kunci-2",
    });
    expect(kasirResult.success).toBe(false);
  });

  it("Bearer tidak valid -> sesi null (fail-closed)", async () => {
    mocks.auth.mockResolvedValue(null);
    mocks.headers.mockResolvedValue(
      headersWith({ authorization: "Bearer token-palsu" })
    );
    mocks.verifyMobileToken.mockResolvedValue(null);

    await expect(resolveActionSession()).resolves.toBeNull();
  });
});

describe("getWebCookieSession (matriks Akses Halaman web tidak memblokir APK)", () => {
  it("permintaan Bearer bukan sesi web, walau auth() mengembalikan sesi", async () => {
    mocks.headers.mockResolvedValue(
      headersWith({ authorization: "Bearer token-mobile" })
    );
    mocks.auth.mockResolvedValue({
      user: { id: "admin-1", role: "ADMIN" },
    });

    await expect(getWebCookieSession()).resolves.toBeNull();
  });

  it("tanpa Bearer, sesi cookie web dikembalikan apa adanya", async () => {
    mocks.headers.mockResolvedValue(headersWith({}));
    mocks.auth.mockResolvedValue({
      user: { id: "admin-1", role: "ADMIN" },
    });

    const session = await getWebCookieSession();
    expect(session?.user.id).toBe("admin-1");
  });
});

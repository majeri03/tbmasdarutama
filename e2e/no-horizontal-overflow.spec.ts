import { test, expect } from "@playwright/test";

// Kategori B: halaman-halaman utama tidak boleh scroll horizontal
// di HP (360px) — tabel lebar harus scroll di container sendiri.
const ROUTES = [
  "/dashboard",
  "/dashboard/pos",
  "/dashboard/sales",
  "/dashboard/purchases",
  "/dashboard/delivery-orders",
  "/dashboard/products",
  "/dashboard/customers",
  "/dashboard/cash",
  "/dashboard/stocks",
  "/dashboard/reports",
];

for (const route of ROUTES) {
  test(`tidak ada overflow horizontal di ${route} (360px)`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await page.goto(route);
    // Tunggu konten selesai dimuat (bukan skeleton kosong).
    await page.waitForTimeout(1500);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    );
    expect(overflow).toBeLessThanOrEqual(1);
  });
}

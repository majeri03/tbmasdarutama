import { test, expect } from "@playwright/test";

// Alur lintas layar (Fase 5): login -> kasir -> bayar -> invoice ->
// utang -> stok -> logout. Test ini hanya MEMBUKA tiap langkah dan
// memastikan layar + modal tampil; TIDAK menyelesaikan pembayaran
// (tidak mengubah data nyata).
test.describe("Alur lintas layar", () => {
  test("login -> POS -> checkout membuka modal bayar -> tutup", async ({ page }) => {
    await page.goto("/dashboard/pos");
    await expect(page.getByRole("heading", { name: /point of sale/i })).toBeVisible();

    // Cari produk pertama lalu tambah ke keranjang (bila ada produk).
    const addBtn = page.getByRole("button", { name: /^tambah$/i }).first();
    if (await addBtn.isVisible().catch(() => false)) {
      await addBtn.click();
      const checkout = page.getByRole("button", { name: /checkout/i }).first();
      await expect(checkout).toBeVisible();
      await checkout.click();
      // Modal bayar / invoice harus tampil.
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toBeHidden();
    } else {
      test.skip(true, "Tidak ada produk untuk ditambah — lewati checkout.");
    }
  });

  test("halaman utang menampilkan data atau pesan kosong (bukan blank)", async ({ page }) => {
    await page.goto("/dashboard/customer-debts");
    await page.waitForTimeout(1500);
    const bodyText = await page.textContent("body");
    expect(bodyText?.length).toBeGreaterThan(50);
    expect(bodyText).not.toMatch(/undefined|NaN|Invalid Date/);
  });

  test("halaman stok menampilkan data atau pesan kosong (bukan blank)", async ({ page }) => {
    await page.goto("/dashboard/stocks");
    await page.waitForTimeout(1500);
    const bodyText = await page.textContent("body");
    expect(bodyText?.length).toBeGreaterThan(50);
    expect(bodyText).not.toMatch(/undefined|NaN|Invalid Date/);
  });
});

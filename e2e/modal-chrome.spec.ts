import { test, expect } from "@playwright/test";

// C-003/C-004/C-005/C-006 + A-008: perilaku modal standar.
// Modal yang diuji: "Tambah Produk" di halaman Produk.
test.describe("Perilaku modal standar", () => {
  test("Escape menutup modal, backdrop bisa diklik, fokus terperangkap", async ({ page }) => {
    await page.goto("/dashboard/products");
    await page.getByRole("button", { name: /tambah produk/i }).click();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();

    // Fokus harus berada di dalam dialog (focus trap / fokus awal).
    const focusedInDialog = await page.evaluate(() => {
      const dialogEl = document.querySelector('[role="dialog"]');
      return !!dialogEl?.contains(document.activeElement);
    });
    expect(focusedInDialog).toBe(true);

    // Body terkunci: halaman belakang tidak bisa di-scroll.
    const bodyLocked = await page.evaluate(
      () => document.body.style.overflow === "hidden"
    );
    expect(bodyLocked).toBe(true);

    // Escape menutup modal.
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    // Buka lagi, lalu tutup lewat klik backdrop (tepi overlay).
    await page.getByRole("button", { name: /tambah produk/i }).click();
    await expect(dialog).toBeVisible();
    await page.mouse.click(10, 10);
    await expect(dialog).toBeHidden();
  });

  test("tombol tutup modal punya aria-label dan area 44px", async ({ page }) => {
    await page.goto("/dashboard/products");
    await page.getByRole("button", { name: /tambah produk/i }).click();
    const closeBtn = page.getByRole("dialog").getByRole("button", { name: /tutup/i }).first();
    await expect(closeBtn).toBeVisible();
    const box = await closeBtn.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(44);
    expect(box?.height).toBeGreaterThanOrEqual(44);
  });
});

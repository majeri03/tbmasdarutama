import { test, expect } from "@playwright/test";

// A-001 + Fase 5: POS di HP — bar keranjang tidak boleh menimpa modal.
test.describe("POS di HP (390x844)", () => {
  test("tidak ada scroll horizontal", async ({ page }) => {
    await page.goto("/dashboard/pos");
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    );
    expect(overflow).toBeLessThanOrEqual(1);
  });

  test("bar keranjang tidak menutupi footer modal", async ({ page }) => {
    await page.goto("/dashboard/pos");
    // Buka keranjang HP (bar bawah) — modal keranjang harus tampil
    // dan tombol di footernya bisa diklik (tidak tertutup bar).
    await page.getByRole("button", { name: /lihat keranjang/i }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();

    const footerBtn = dialog.getByRole("button", { name: /checkout|bayar/i }).first();
    await expect(footerBtn).toBeVisible();
    // Titik tengah tombol harus milik tombol itu sendiri, bukan bar bawah.
    const box = await footerBtn.boundingBox();
    expect(box).not.toBeNull();
    const elAtPoint = await page.evaluate(
      ({ x, y }) => {
        const el = document.elementFromPoint(x, y);
        return el?.closest("button")?.textContent ?? el?.tagName ?? "";
      },
      { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 }
    );
    expect(elAtPoint.toLowerCase()).toContain("checkout");
  });
});

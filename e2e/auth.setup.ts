import { test as setup, expect } from "@playwright/test";

// Setup: login sekali lalu simpan sesi untuk semua test.
// Butuh env TEST_EMAIL dan TEST_PASSWORD (akun kasir/admin uji).
// Turnstile: di dev, isi TURNSTILE_SECRET_KEY di .env.local; bila
// widget Turnstile muncul di halaman login, login manual sekali lalu
// jalankan ulang — sesi tersimpan dan test berikutnya memakainya.
const authFile = "e2e/.auth/session.json";

setup("login dan simpan sesi", async ({ page }) => {
  const email = process.env.TEST_EMAIL;
  const password = process.env.TEST_PASSWORD;
  if (!email || !password) {
    throw new Error(
      "Set TEST_EMAIL dan TEST_PASSWORD dulu (akun uji di aplikasi), " +
        "lalu jalankan: npm run test:e2e"
    );
  }

  await page.goto("/login");
  await page.getByLabel(/alamat email/i).fill(email);
  await page.getByLabel(/kata sandi|password/i).fill(password);
  await page.getByRole("button", { name: /masuk|login/i }).click();

  // Berhasil bila sampai di dashboard (bukan lagi di /login).
  await expect(page).not.toHaveURL(/\/login/, { timeout: 30000 });
  await page.context().storageState({ path: authFile });
});

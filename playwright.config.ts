import { defineConfig, devices } from "@playwright/test";

// Audit UI Fase 5 — test E2E untuk alur kritis & bug Critical/High.
// Dijalankan di LAPTOP (bukan sandbox): butuh DB + Prisma client yang
// sudah ter-generate dan akun login uji.
//   1. Buat akun kasir uji di aplikasi (atau pakai akun yang ada).
//   2. Set env:  TEST_EMAIL=...  TEST_PASSWORD=...
//   3. Jalan:    npm run test:e2e
// Login pertama kali menyimpan sesi ke e2e/.auth/session.json
// (file ini JANGAN di-commit — sudah di .gitignore).
const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || "http://localhost:3100";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: "list",
  use: {
    baseURL: BASE_URL,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },
  projects: [
    // Login sekali, dipakai semua proyek di bawah.
    { name: "setup", testMatch: /.*\.setup\.ts/ },
    {
      name: "desktop",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1366, height: 768 },
        storageState: "e2e/.auth/session.json",
      },
      dependencies: ["setup"],
    },
    {
      name: "mobile",
      use: {
        ...devices["iPhone 12"],
        viewport: { width: 390, height: 844 },
        storageState: "e2e/.auth/session.json",
      },
      dependencies: ["setup"],
    },
  ],
  // Jalankan dev server otomatis bila belum jalan.
  webServer: {
    command: "npm run dev -- -p 3100",
    url: `${BASE_URL}/login`,
    reuseExistingServer: !process.env.CI,
    timeout: 120 * 1000,
  },
});

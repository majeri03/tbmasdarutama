import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    // Test murni tidak butuh DB/server — yang butuh DB ditulis terpisah
    // dan ditandai "needs DB" (lihat fix-log-web-round2.md).
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});

import { defineConfig } from "vitest/config";
import path from "node:path";

// Default run = fast unit and mocked route tests (no database). PostgreSQL tests: `npm run test:integration`.
export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname) } },
  test: { environment: "node", include: ["tests/**/*.test.js"], exclude: ["tests/integration/**/*.test.js", "tests/e2e/**/*.e2e.test.js"] },
});

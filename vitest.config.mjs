import { defineConfig } from "vitest/config";
import path from "node:path";

// Default run = fast unit tests only (no database). Integration tests: `npm run test:integration`.
export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname) } },
  test: { environment: "node", include: ["tests/unit/**/*.test.js"] },
});

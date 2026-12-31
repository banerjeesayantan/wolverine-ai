import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname) } },
  test: {
    environment: "node",
    include: ["tests/e2e/**/*.e2e.test.js"],
    testTimeout: 20_000,
    hookTimeout: 20_000,
  },
});

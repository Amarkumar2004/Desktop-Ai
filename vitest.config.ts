import { defineConfig } from "vitest/config";
import os from "os";
import path from "path";

export default defineConfig({
  test: {
    environment: "node",
    // Services persist under %LOCALAPPDATA%\.susi. Keep test runs out of the real app data.
    env: { LOCALAPPDATA: path.join(os.tmpdir(), "susi-vitest") },
    include: ["src/**/__tests__/**/*.{test,spec}.{ts,tsx}"],
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});

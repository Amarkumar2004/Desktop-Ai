import { defineConfig } from "vitest/config";
import os from "os";
import path from "path";

export default defineConfig({
  test: {
    environment: "node",
    env: {
      // Services persist under %LOCALAPPDATA%\.susi. Keep test runs out of the real app data.
      LOCALAPPDATA: path.join(os.tmpdir(), "susi-vitest"),
      // The keys of whoever runs the tests are not for testing.
      GEMINI_API_KEY: "", GOOGLE_API_KEY: "", ANTHROPIC_API_KEY: "", OPENAI_API_KEY: "", GROQ_API_KEY: "",
      OPENROUTER_API_KEY: "", ELEVENLABS_API_KEY: "",
    },
    include: ["src/**/__tests__/**/*.{test,spec}.{ts,tsx}"],
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});

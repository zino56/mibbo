import { defineConfig } from "vitest/config";

export default defineConfig(({ mode }) => ({
  // Never load project .env files into the test runner.
  envDir: false,
  test: {
    // Only the explicit integration mode starts disposable Docker fixtures.
    env: { MIBBO_TEST_DATABASE: mode === "integration" ? "docker" : "off" },
    fileParallelism: false,
    hookTimeout: mode === "integration" ? 180_000 : 10_000,
  },
}));

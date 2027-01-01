import { defineConfig } from "vitest/config";

export default defineConfig(({ mode }) => ({
  // Never load project .env files into the test runner.
  envDir: false,
  test: {
    // Only the explicit integration mode starts disposable Docker fixtures.
    env: { MIBBO_TEST_DATABASE: mode === "integration" ? "docker" : "off" },
    fileParallelism: false,
    // Real password hashing and HTTP requests can exceed the unit budget.
    testTimeout: mode === "integration" ? 30_000 : 5_000,
    hookTimeout: mode === "integration" ? 180_000 : 10_000,
  },
}));

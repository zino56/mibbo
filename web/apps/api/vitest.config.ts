import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Both suites truncate and recreate shared PostgreSQL state, so they must not
    // run concurrently against the same database.
    fileParallelism: false,
  },
});

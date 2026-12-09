import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    // Database tests share one Postgres database and reset it per file.
    fileParallelism: false,
  },
});

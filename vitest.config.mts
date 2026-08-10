import { defineConfig } from "vitest/config";

/**
 * Runs the tests in tests/, which is where the checks that span every plugin live.
 *
 * The boundary test in particular had been sitting here unrun since the split: this repository had
 * no Vitest setup, so the guard that fails when a plugin imports past the SDK was enforcing
 * nothing. It is the check the whole SDK boundary rests on.
 */
export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
  },
});

import { defineConfig } from "vitest/config";

/**
 * Runs the tests in tests/, which is where the checks that span every plugin live, AND each
 * plugin's own frontend tests, which live beside the file they test.
 *
 * The boundary test in particular had been sitting here unrun since the split: this repository had
 * no Vitest setup, so the guard that fails when a plugin imports past the SDK was enforcing
 * nothing. It is the check the whole SDK boundary rests on.
 *
 * The second pattern is the same mistake one level down. `tests/**` was the only include, so
 * jenkins/web/src/jenkinsfile.test.ts and pipelineBrowse.test.ts had never executed either -
 * present, plausible, and enforcing nothing. Tests belong next to what they test
 * (core's Specs/CodeStandards.md 1.4); the runner has to be told where that is.
 */
export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts", "*/web/src/**/*.test.ts"],
    alias: {
      // The published SDK throws on import by design - it is a host-provided runtime, not a
      // library. Plugin code that imports VALUES from it therefore cannot be loaded under Vitest
      // without this. See tests/stubs/plugin-sdk.ts for what is and is not worth stubbing.
      "@agileplanner/plugin-sdk": new URL("./tests/stubs/plugin-sdk.ts", import.meta.url).pathname,
    },
  },
});

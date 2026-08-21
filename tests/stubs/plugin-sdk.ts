/**
 * A test-time runtime for `@agileplanner/plugin-sdk`.
 *
 * The published package deliberately has NO runtime: it throws on import, because the SDK is
 * provided by the host through an import map at runtime (core's Specs/FrontendPlugins.md). That is
 * right for the browser and leaves plugin code that imports SDK *values* untestable in this
 * repository - importing the module under Vitest raises "has no standalone runtime".
 *
 * So the test run aliases the specifier here (see vitest.config.mts). Only the pure helpers plugin
 * code actually imports are needed; anything that needs the host's store or registry cannot be
 * unit-tested here at all, and should not be stubbed into looking as though it can.
 *
 * These mirror core's `AgilePlanner.WebReact/src/ciStatus.ts`, which is what the host exports. They
 * are one-line predicates over a CI status string, and a divergence would show up as a plugin test
 * that passes against behaviour the host does not have - so keep them identical, or delete them and
 * let the import fail loudly.
 */

export const isCiPass = (s?: string | null) => s?.toLowerCase() === "success";

export const isCiFail = (s?: string | null) => {
  const l = s?.toLowerCase();
  return l === "failed" || l === "failure";
};

export const isCiBuilding = (s?: string | null) => s?.toLowerCase() === "building";

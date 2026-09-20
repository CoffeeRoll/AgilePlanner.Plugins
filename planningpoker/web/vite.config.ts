import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { agilePlannerPlugin } from "@agileplanner/plugin-sdk/build";

/**
 * Builds this plugin into a single ES module the host loads at runtime.
 *
 * Almost everything lives in agilePlannerPlugin: library mode, which modules to leave to the host,
 * output naming, and the manifest. Those are a contract rather than choices this plugin makes.
 *
 * Note what is absent: any path back into the AgilePlanner repository. The SDK arrives as a
 * package, the same way it will from a registry.
 */
export default defineConfig({
  plugins: [
    react(),
    agilePlannerPlugin({ id: "planningpoker", backendPlugin: "Planning poker", sdk: "^2" }),
  ],
});

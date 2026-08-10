// Works around npm/cli#4828: npm intermittently skips optional dependencies, and rolldown —
// which vitest and vite build on — ships its native binary as one. When it is missing, every
// build and every test run dies with "Cannot find native binding" and a suggestion to delete
// node_modules and try again, which does not help because the next install skips it too.
//
// Reproduced here on a plain install as well as a workspace one, so this is npm's behaviour
// rather than anything about this repo's layout. The fix is to ask for the binding directly,
// which does work; this just does that automatically after install, on the platforms that
// need it, and does nothing when the binding is already present. Linux containers land in the
// no-op path, which is why the images build without it.
//
// Delete this once npm/cli#4828 is fixed and the binding installs on its own.
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";

const BINDINGS = {
  "win32-x64": "@rolldown/binding-win32-x64-msvc",
  "win32-arm64": "@rolldown/binding-win32-arm64-msvc",
  "darwin-x64": "@rolldown/binding-darwin-x64",
  "darwin-arm64": "@rolldown/binding-darwin-arm64",
};

const pkg = BINDINGS[`${process.platform}-${process.arch}`];
if (!pkg) process.exit(0);

const require = createRequire(import.meta.url);
try {
  require.resolve(`${pkg}/package.json`);
  process.exit(0); // already there — the normal case, and every case once npm is fixed
} catch {
  // not installed; fall through
}

// Match whatever rolldown itself resolved to, so the binding cannot drift from its host.
let version;
try {
  version = require("rolldown/package.json").version;
} catch {
  process.exit(0); // no rolldown, nothing to bind
}

console.log(`Installing ${pkg}@${version} (npm/cli#4828 skipped it).`);
try {
  execFileSync("npm", ["install", "--no-save", "--no-audit", "--no-fund", `${pkg}@${version}`], {
    stdio: "inherit",
    shell: process.platform === "win32",
  });
} catch {
  console.warn(`Could not install ${pkg}. Builds and tests will fail until it is present.`);
}

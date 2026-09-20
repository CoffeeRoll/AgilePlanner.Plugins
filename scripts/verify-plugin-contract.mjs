// Checks the built plugins against the built host: every bare specifier a plugin imports must be
// in the host's import map, and every NAME it imports must be one that module actually exports.
//
// This is the only check that sees both halves. A plugin build knows its imports but not whether
// the host provides them; the host build knows its exports but not what anyone wants. The gap
// between them is invisible until a browser refuses the module, which is why two separate bugs
// lived there - the host shipped React exporting five minified internals, and shipped shared
// entries with no exports at all. Both built cleanly. Both would have failed every plugin.
//
// Run after `npm run build && npm run build:plugins`.
import { init, parse } from "es-module-lexer";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = dirname(dirname(fileURLToPath(import.meta.url)));
const hostDist = join(repo, "AgilePlanner.WebReact", "dist");

await init;

const fail = (message) => {
  console.error(`\n${message}`);
  process.exitCode = 1;
};

if (!existsSync(join(hostDist, "index.html"))) {
  fail(`No host build at ${hostDist}. Run "npm run build" first.`);
  process.exit(1);
}

// The import map is the host's promise about what plugins may import.
const html = readFileSync(join(hostDist, "index.html"), "utf-8");
const importMap = JSON.parse(/<script type="importmap">([\s\S]*?)<\/script>/.exec(html)[1]).imports;

/** Exported names of each module the import map points at. */
const hostExports = new Map(
  Object.entries(importMap).map(([specifier, url]) => {
    const [, exports] = parse(readFileSync(join(hostDist, url.replace(/^\//, "")), "utf-8"));
    return [specifier, new Set(exports.map((e) => e.n))];
  }),
);

/**
 * Bare imports of a built plugin, as specifier -> names actually imported.
 *
 * Statements are located with the lexer rather than matched as text. MUI ships an error message
 * containing the literal string `import { green } from "@mui/material/colors";`, and a regex over
 * the bundle reports it as a deep import that the host does not provide - a convincing false
 * positive that cost two rounds of investigation before.
 */
function importsOf(dist) {
  const wanted = new Map();
  for (const file of readdirSync(dist).filter((f) => f.endsWith(".js"))) {
    const source = readFileSync(join(dist, file), "utf-8");
    const [imports] = parse(source);
    for (const entry of imports) {
      if (entry.d > -1 || !entry.n || entry.n.startsWith(".")) continue;
      const names = wanted.get(entry.n) ?? new Set();
      const clause = source.slice(entry.ss, entry.s);
      const named = /\{([^}]*)\}/.exec(clause);
      // A default import is anything named between `import` and `{` or `from`.
      if (/^import\s+[\w$]/.test(clause)) names.add("default");
      for (const part of (named?.[1] ?? "").split(",")) {
        const name = part.trim().split(/\s+as\s+/)[0].trim();
        if (name) names.add(name);
      }
      wanted.set(entry.n, names);
    }
  }
  return wanted;
}

const plugins = readdirSync(repo)
  .filter((e) => /^AgilePlanner\.Plugins\./.test(e))
  .map((e) => ({ name: e, dist: join(repo, e, "web", "dist") }))
  .filter((p) => existsSync(p.dist));

if (plugins.length === 0) {
  fail('No built plugins found. Run "npm run build:plugins" first.');
  process.exit(1);
}

for (const { name, dist } of plugins) {
  const problems = [];
  for (const [specifier, names] of importsOf(dist)) {
    const exports = hostExports.get(specifier);
    if (!exports) {
      problems.push(`imports "${specifier}", which the host's import map does not cover`);
      continue;
    }
    const missing = [...names].filter((n) => !exports.has(n));
    if (missing.length > 0) {
      problems.push(`imports ${missing.join(", ")} from "${specifier}", which does not export them`);
    }
  }
  if (problems.length > 0) fail(`${name}\n  ${problems.join("\n  ")}`);
  else console.log(`ok  ${name}`);
}

if (!process.exitCode) console.log(`\nAll ${plugins.length} plugins resolve against the host.`);

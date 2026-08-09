import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * A plugin may import from `@agileplanner/plugin-sdk` and from its own folder. Nothing else.
 *
 * This is the acceptance criterion from Specs/FrontendPlugins.md, kept honest by a test rather
 * than a convention. Plugins are moving into their own repository, where a relative path into
 * core simply will not resolve — and the failure would arrive in the middle of the move,
 * attributed to the move. Better to fail here, on the commit that adds the import.
 *
 * It is a test rather than a lint rule because it is a PATH question: whether an import
 * resolves outside the plugin's own directory. `../x` means "still inside me" from a nested
 * file and "core" from a top-level one — the same string, two answers — so matching specifier
 * text (which is all `no-restricted-imports` can do) cannot express it. The rule that could,
 * `import/no-restricted-paths`, needs eslint-plugin-import, which supports ESLint 9 at most.
 */
const WEB_SRC = fileURLToPath(new URL("..", import.meta.url));
const REPO = resolve(WEB_SRC, "../..");

/** Every plugin's root directory: the web half of each plugin project. */
function pluginRoots(): { name: string; root: string }[] {
  return readdirSync(REPO).flatMap((entry) => {
    const beside = /^AgilePlanner\.Plugins\.(.+)$/.exec(entry);
    const root = join(REPO, entry, "web", "src");
    return beside && existsSync(root) ? [{ name: beside[1].toLowerCase(), root }] : [];
  });
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    return statSync(full).isDirectory() ? sourceFiles(full) : /\.tsx?$/.test(entry) ? [full] : [];
  });
}

/** Every module specifier in `from "…"` and `import("…")`. */
function importedModules(source: string): string[] {
  return [...source.matchAll(/(?:from|import)\s*\(?\s*"([^"]+)"/g)].map((m) => m[1]);
}

describe("frontend plugin boundary", () => {
  const roots = pluginRoots();

  it("finds every plugin", () => {
    // Guards the guard: a move that stopped matching here would make the assertions below
    // vacuously pass, which is exactly how a boundary quietly stops being enforced.
    expect(roots.map((r) => r.name).sort()).toEqual(["gitea", "jenkins", "planningpoker", "wikijs"]);
  });

  for (const { name, root } of roots) {
    describe(name, () => {
      it.each(sourceFiles(root))("%s reaches no further than the SDK", (file) => {
        const escaping = importedModules(readFileSync(file, "utf-8"))
          .filter((m) => m.startsWith("."))
          // Resolve against the importing file and keep only what lands outside the plugin.
          .filter((m) => relative(root, resolve(dirname(file), m)).startsWith(".."));

        expect(
          escaping,
          `${file} imports ${escaping.join(", ")} from outside its plugin. Import it from ` +
            `"@agileplanner/plugin-sdk" instead — and if the SDK does not export it yet, that ` +
            `is the decision to make: adding it to the SDK is adding it to the plugin contract.`,
        ).toEqual([]);
      });
    });
  }
});

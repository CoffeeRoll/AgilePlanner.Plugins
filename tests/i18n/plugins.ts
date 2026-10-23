import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * What the translation guards read: each plugin, its catalog, and its frontend source
 * (Specs/Internationalization.md section 4).
 */

export const REPO = fileURLToPath(new URL("../..", import.meta.url));

export interface Plugin {
  /** The plugin's folder: `gitea`. */
  dir: string;
  /** Its package id, which names its catalog's namespace: `AgilePlanner.Plugins.Gitea`. */
  packageId: string;
  /** `locales/en-US.json` at the plugin's root, or null when it has none. */
  catalogFile: string | null;
  /** Its frontend source, tests excluded; empty for a plugin with no frontend. */
  sources: string[];
}

/** Every plugin: a folder holding the `AgilePlanner.Plugins.<Name>.csproj` its package is built from. */
export function plugins(): Plugin[] {
  return readdirSync(REPO, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name !== "tests" && e.name !== "node_modules")
    .flatMap((e) => {
      const project = readdirSync(join(REPO, e.name)).find((f) => /^AgilePlanner\.Plugins\.\w+\.csproj$/.test(f));
      if (!project) return [];
      const catalog = join(REPO, e.name, "locales", "en-US.json");
      const web = join(REPO, e.name, "web", "src");
      return [
        {
          dir: e.name,
          packageId: project.replace(/\.csproj$/, ""),
          catalogFile: existsSync(catalog) ? catalog : null,
          sources: existsSync(web) ? sourceFiles(web) : [],
        },
      ];
    });
}

/** The plugin's en-US catalog, parsed. */
export function catalogOf(plugin: Plugin): Record<string, unknown> {
  if (!plugin.catalogFile) throw new Error(`${plugin.dir} has no locales/en-US.json.`);
  return JSON.parse(readFileSync(plugin.catalogFile, "utf8")) as Record<string, unknown>;
}

/** Every string in a catalog with its dotted key: ["page.title", "Pipelines"]. */
export function catalogEntries(node: unknown, prefix = ""): [string, string][] {
  if (typeof node === "string") return [[prefix, node]];
  return Object.entries(node as Record<string, unknown>).flatMap(([key, value]) =>
    catalogEntries(value, prefix ? `${prefix}.${key}` : key),
  );
}

/**
 * The key the source writes. A plural is stored as `runs_one` and `runs_other`, but called as
 * `t("runs", { count })`, and i18next picks the form.
 */
export const sourceKey = (key: string) => key.replace(/_(?:ordinal_)?(?:zero|one|two|few|many|other)$/, "");

/** Every key a catalog defines, as the source writes it. */
export const catalogKeys = (catalog: unknown) => new Set(catalogEntries(catalog).map(([key]) => sourceKey(key)));

export function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(entry) && !/\.(test|d)\.tsx?$/.test(entry) ? [full] : [];
  });
}

/** A file's path from the repository's root, for messages. */
export const relative = (file: string) => file.slice(REPO.length).replace(/\\/g, "/").replace(/^\//, "");

/**
 * Comments removed and line numbers kept, so a file may explain a rule without breaking it.
 * (Core's own guards do the same.)
 */
export const stripComments = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, "")).replace(/\/\/[^\n]*/g, "");

// Builds every plugin's frontend, discovering them by scanning for */web rather than consulting
// a list. A list would be a second place to remember; the directory layout is the record.
//
// --out stages each build as <dir>/<AssemblyName>/web/, the shape the host expects under
// plugins/ - so whatever ships these does one copy and keeps no list of its own.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = dirname(dirname(fileURLToPath(import.meta.url)));

// --out <dir> also stages each build as <dir>/<ProjectName>/web/, which is the layout the API
// image expects under plugins/. Staging here rather than in the Dockerfile keeps ONE list of
// plugins - this script's directory scan - instead of a COPY per plugin that has to be kept in
// step. This repo has already shipped an image missing a plugin because such a list was not.
const outIndex = process.argv.indexOf("--out");
const outDir = outIndex > -1 ? process.argv[outIndex + 1] : null;

/** Source directories are short and lowercase; the PUBLISHED name is the assembly name, which
 *  is what the host's loader keys a plugin directory on. */
const assemblyNames = {
  gitea: "AgilePlanner.Plugins.Gitea",
  jenkins: "AgilePlanner.Plugins.Jenkins",
  planningpoker: "AgilePlanner.Plugins.PlanningPoker",
  wikijs: "AgilePlanner.Plugins.WikiJs",
};

const plugins = readdirSync(repo, { withFileTypes: true })
  .filter((e) => e.isDirectory() && e.name in assemblyNames)
  .map((e) => ({ project: assemblyNames[e.name], web: join(repo, e.name, "web") }))
  .filter(({ web }) => existsSync(join(web, "package.json")))
  // A plugin with no build script has no frontend half - Triage, today.
  .filter(({ web }) => JSON.parse(readFileSync(join(web, "package.json"), "utf-8")).scripts?.build);

if (plugins.length === 0) {
  console.error("No plugin frontends found. Expected <plugin>/web/package.json.");
  process.exit(1);
}

for (const { project, web } of plugins) {
  console.log(`\n=== ${project} ===`);
  // Fails the whole run on the first bad plugin: these builds enforce the host boundary, so a
  // failure here is a plugin that would not load, not a warning to scroll past.
  execFileSync("npm", ["run", "build"], {
    cwd: web,
    stdio: "inherit",
    shell: process.platform === "win32",
  });

  if (outDir) {
    const staged = join(outDir, project, "web");
    mkdirSync(staged, { recursive: true });
    cpSync(join(web, "dist"), staged, { recursive: true });
    console.log(`staged -> ${staged}`);
  }
}

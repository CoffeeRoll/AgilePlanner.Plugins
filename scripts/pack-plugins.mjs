// Packs each plugin as a NuGet package that a running AgilePlanner can INSTALL.
//
// A plugin package is not a library - nothing compiles against it. It carries the plugin's whole
// publish output plus its web bundle under `plugin/`, so unpacking that one folder into the host's
// plugins directory is the entire install. `dotnet pack` on its own produces lib/net10.0, which is
// the shape for something you reference, not something you deploy.
//
// Driven by an explicit .nuspec rather than MSBuild pack items. Pack items have to be contributed
// before the nuspec is generated, and getting that ordering subtly wrong produces a package that
// builds happily with nothing in it - which is exactly what happened first.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = dirname(dirname(fileURLToPath(import.meta.url)));
const outDir = join(repo, "artifacts");

/** Source directory -> the assembly name, which is also the package id and the install directory. */
const plugins = {
  gitea: "AgilePlanner.Plugins.Gitea",
  jenkins: "AgilePlanner.Plugins.Jenkins",
  planningpoker: "AgilePlanner.Plugins.PlanningPoker",
  triage: "AgilePlanner.Plugins.Triage",
  wikijs: "AgilePlanner.Plugins.WikiJs",
};

/** Contract assemblies the HOST provides. A copy in the package is ignored at best. */
const hostProvided = /^(AgilePlanner\.PluginSdk.*|AgilePlanner\.Dtos)\.dll$/;

/**
 * The plugin's one-line description, taken from the first paragraph of its README.
 *
 * This text is not packaging trivia: the plugin browser shows it to an administrator deciding
 * what to install. It used to be a fixed sentence about unpacking `plugin/` into the host's
 * directory, which describes the package to whoever opens the .nupkg and tells the person
 * actually reading it nothing about what the plugin does.
 *
 * Sourced from the README so there is one description per plugin rather than two that drift.
 */
function summaryFor(dir, assembly) {
  const readme = join(repo, dir, "README.md");
  if (existsSync(readme)) {
    const body = readFileSync(readme, "utf-8")
      .replace(/<!--[\s\S]*?-->/g, "")   // the provenance comment at the top
      .replace(/^#.*$/m, "");            // the title
    const paragraph = body.split(/\n\s*\n/).map((p) => p.trim()).find((p) => p.length > 0);
    if (paragraph) {
      return paragraph
        .replace(/\s+/g, " ")
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")   // links keep their text
        .replace(/\*\*([^*]+)\*\*/g, "$1")         // and emphasis is markdown, not description
        .replace(/`([^`]+)`/g, "$1");
    }
  }
  console.warn(`  ${assembly}: no README paragraph found; falling back to a generic description.`);
  return `The ${assembly} plugin for AgilePlanner.`;
}

const props = readFileSync(join(repo, "Directory.Build.props"), "utf-8");

/** From Directory.Build.props, so the packed version cannot disagree with the built one. */
const version = process.env.PLUGIN_VERSION ?? /<PluginVersion>([^<]+)<\/PluginVersion>/.exec(props)?.[1];
if (!version) throw new Error("No <PluginVersion> in Directory.Build.props.");

/** Read from Directory.Build.props so the licence is stated once for every plugin. */
const license = /<PluginLicense>([^<]+)<\/PluginLicense>/.exec(props)?.[1];
if (!license) {
  // Refused rather than defaulted: a package with no licence produces a blank field in the
  // install confirmation, which is worse than not shipping.
  throw new Error("No <PluginLicense> in Directory.Build.props; plugin packages must state one.");
}
const run = (cmd, args, cwd) =>
  execFileSync(cmd, args, { cwd, stdio: "inherit", shell: process.platform === "win32" });

mkdirSync(outDir, { recursive: true });

for (const [dir, assembly] of Object.entries(plugins)) {
  const source = join(repo, dir);
  const stage = join(source, "obj", "plugin-package");
  console.log(`\n=== ${assembly} ===`);

  rmSync(stage, { recursive: true, force: true });
  run("dotnet", ["publish", join(source, `${assembly}.csproj`), "-c", "Release",
                 "-o", stage, "--nologo", "-v", "q", "-p:UseAppHost=false"]);

  for (const file of readdirSync(stage)) {
    if (hostProvided.test(file) || file.endsWith(".pdb")) rmSync(join(stage, file), { force: true });
  }

  // The frontend, when the plugin has one. Built beforehand by scripts/build-plugins.mjs.
  const webDist = join(source, "web", "dist");
  if (existsSync(webDist)) cpSync(webDist, join(stage, "web"), { recursive: true });

  // The plugin's catalogs, at the package's root where the host looks for them. Every plugin has
  // them, the ones without a frontend included: the host shows their labels.
  const locales = join(source, "locales");
  if (!existsSync(join(locales, "en-US.json"))) throw new Error(`${assembly} has no locales/en-US.json.`);
  cpSync(locales, join(stage, "locales"), { recursive: true });

  // `**` under a single `plugin` target keeps the directory shape, which is what makes unpacking
  // the install rather than a reassembly job.
  const nuspec = join(source, "obj", `${assembly}.nuspec`);
  writeFileSync(nuspec, `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://schemas.microsoft.com/packaging/2013/05/nuspec.xsd">
  <metadata>
    <id>${assembly}</id>
    <version>${version}</version>
    <authors>AgilePlanner</authors>
    <license type="expression">${license}</license>
    <description>${summaryFor(dir, assembly)}</description>
    <tags>agileplanner-plugin</tags>
  </metadata>
  <files>
    <file src="**" target="plugin" />
  </files>
</package>
`);

  run("dotnet", ["pack", join(source, `${assembly}.csproj`), "-c", "Release", "-o", outDir,
                 "--nologo", "-v", "q", `-p:NuspecFile=${nuspec}`, `-p:NuspecBasePath=${stage}`]);
}

console.log(`\nPacked ${Object.keys(plugins).length} plugins into ${outDir}`);

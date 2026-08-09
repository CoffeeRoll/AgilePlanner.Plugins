// Packs each plugin as a NuGet package that a running AgilePlanner can INSTALL.
//
// A plugin package is not a library — nothing compiles against it. It carries the plugin's whole
// publish output plus its web bundle under `plugin/`, so unpacking that one folder into the host's
// plugins directory is the entire install. `dotnet pack` on its own produces lib/net10.0, which is
// the shape for something you reference, not something you deploy.
//
// Driven by an explicit .nuspec rather than MSBuild pack items. Pack items have to be contributed
// before the nuspec is generated, and getting that ordering subtly wrong produces a package that
// builds happily with nothing in it — which is exactly what happened first.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = dirname(dirname(fileURLToPath(import.meta.url)));
const outDir = join(repo, "artifacts");

/** Source directory -> the assembly name, which is also the package id and the install directory. */
const plugins = {
  gitea: "AgilePlanner.Plugins.Gitea",
  jenkins: "AgilePlanner.Plugins.Jenkins",
  mattermost: "AgilePlanner.Plugins.Mattermost",
  planningpoker: "AgilePlanner.Plugins.PlanningPoker",
  wikijs: "AgilePlanner.Plugins.WikiJs",
};

/** Contract assemblies the HOST provides. A copy in the package is ignored at best. */
const hostProvided = /^(AgilePlanner\.PluginSdk.*|AgilePlanner\.Dtos)\.dll$/;

const version = process.env.PLUGIN_VERSION ?? "1.0.0";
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

  // `**` under a single `plugin` target keeps the directory shape, which is what makes unpacking
  // the install rather than a reassembly job.
  const nuspec = join(source, "obj", `${assembly}.nuspec`);
  writeFileSync(nuspec, `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://schemas.microsoft.com/packaging/2013/05/nuspec.xsd">
  <metadata>
    <id>${assembly}</id>
    <version>${version}</version>
    <authors>AgilePlanner</authors>
    <description>AgilePlanner plugin: ${assembly}. Install unit, not a library — unpack plugin/ into the host's plugins directory.</description>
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

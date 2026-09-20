using AgilePlanner.PluginSdk;
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Runtime.Loader;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Xml.Linq;

namespace AgilePlanner.Plugins.CatalogGenerator;

/// <summary>
/// Builds catalog.json from the packages that were actually produced
/// (core's Specs/PluginInstallation.md).
///
/// <para>
/// The catalog is a BUILD ARTIFACT, never a hand-edited file. A hand-maintained one drifts, and
/// the way it drifts is the worst possible: it describes a version the feed does not have, so the
/// install fails after an administrator has already read the permissions and decided to trust it.
/// Everything here is read out of the .nupkg - nothing is typed twice.
/// </para>
///
/// <para>
/// Capabilities come from the plugin's own <see cref="IPluginCapabilityDeclaration"/>, by loading
/// the assembly and asking it. That is the only source that cannot disagree with what the host
/// will enforce at runtime, which matters because this document is what an administrator reads
/// before deciding.
/// </para>
/// </summary>
public static class Program
{
    /// <summary>
    /// Fields that describe the PLUGIN rather than one release of it, so they follow the newest
    /// package instead of whichever file was read first.
    /// </summary>
    private static readonly string[] PluginMetadataFields = ["name", "summary", "source", "backendPlugin"];

    public static int Main(string[] args)
    {
        var repo = args.Length > 0 ? args[0] : Directory.GetCurrentDirectory();
        var artifacts = Path.Combine(repo, "artifacts");
        var output = args.Length > 1 ? args[1] : Path.Combine(repo, "catalog", "catalog.json");

        if (!Directory.Exists(artifacts))
        {
            Console.Error.WriteLine($"No artifacts directory at {artifacts}. Run scripts/pack-plugins.mjs first.");
            return 1;
        }

        var packages = Directory.GetFiles(artifacts, "AgilePlanner.Plugins.*.nupkg");
        if (packages.Length == 0)
        {
            Console.Error.WriteLine($"No plugin packages in {artifacts}.");
            return 1;
        }

        // Grouped by id: one catalog entry per plugin, with every published version under it.
        var byPlugin = new Dictionary<string, JsonObject>(StringComparer.OrdinalIgnoreCase);
        var versionsById = new Dictionary<string, JsonArray>(StringComparer.OrdinalIgnoreCase);
        // The highest version seen per plugin, so metadata can follow the newest package.
        var newestById = new Dictionary<string, System.Version>(StringComparer.OrdinalIgnoreCase);

        foreach (var path in packages.OrderBy(p => p))
        {
            var entry = Describe(path);
            if (entry is null)
            {
                return 1;
            }

            var (id, plugin, version) = entry.Value;
            if (!byPlugin.ContainsKey(id))
            {
                byPlugin[id] = plugin;
                versionsById[id] = [];
                newestById[id] = new System.Version(0, 0);
                plugin["versions"] = versionsById[id];
            }

            // Plugin-level metadata comes from the NEWEST package, not the first one read.
            //
            // The summary, name and source describe the plugin as it is now; every one of them can
            // change between releases, and the description in particular did - it used to be a
            // fixed sentence about unpacking `plugin/` into the host's directory before it started
            // being taken from each plugin's README.
            //
            // Files are enumerated in filename order, so the first package read is the OLDEST one
            // (and lexicographic order is not version order anyway: "2.10.0" sorts before "2.9.0").
            // Taking metadata from it meant the plugin browser showed administrators a description
            // that had been replaced several releases earlier, with no way to tell from the catalog
            // that it was stale.
            var parsedVersion = System.Version.TryParse(
                version["version"]!.GetValue<string>(), out var pv) ? pv : new System.Version(0, 0);
            if (parsedVersion > newestById[id])
            {
                newestById[id] = parsedVersion;
                foreach (var field in PluginMetadataFields)
                {
                    if (plugin[field] is { } value)
                    {
                        byPlugin[id][field] = value.DeepClone();
                    }
                }
            }

            versionsById[id].Add(version);
            Console.WriteLine($"  {id} {version["version"]}");
        }

        // Newest first, so a reader that takes the head gets the latest without sorting.
        foreach (var (id, versions) in versionsById)
        {
            var ordered = versions.Select(v => v!.DeepClone()).OrderByDescending(
                v => System.Version.TryParse(v["version"]!.GetValue<string>(), out var parsed)
                    ? parsed : new System.Version(0, 0)).ToList();
            var replacement = new JsonArray();
            foreach (var v in ordered) replacement.Add(v);
            byPlugin[id]["versions"] = replacement;
        }

        var catalog = new JsonObject
        {
            ["schema"] = 1,
            ["name"] = "AgilePlanner first-party plugins",
            ["publisher"] = new JsonObject
            {
                ["name"] = "AgilePlanner",
                ["url"] = "https://github.com/agileplanner",
            },
            // Whoever reads this can tell how old it is without asking the server it came from.
            ["generated"] = DateTime.UtcNow.ToString("O", CultureInfo.InvariantCulture),
            ["plugins"] = new JsonArray(byPlugin.Values.OrderBy(p => p["id"]!.GetValue<string>())
                .Select(p => (JsonNode)p).ToArray()),
        };

        Directory.CreateDirectory(Path.GetDirectoryName(output)!);
        File.WriteAllText(output,
            catalog.ToJsonString(new JsonSerializerOptions { WriteIndented = true }) + Environment.NewLine);
        Console.WriteLine($"\nWrote {output}");
        return 0;
    }

    /// <summary>
    /// Everything the catalog says about one package, read out of the package itself.
    /// </summary>
    private static (string Id, JsonObject Plugin, JsonObject Version)? Describe(string packagePath)
    {
        using var archive = ZipFile.OpenRead(packagePath);

        var nuspecEntry = archive.Entries.FirstOrDefault(e => e.FullName.EndsWith(".nuspec", StringComparison.OrdinalIgnoreCase));
        if (nuspecEntry is null)
        {
            Console.Error.WriteLine($"{Path.GetFileName(packagePath)} has no .nuspec.");
            return null;
        }

        XDocument nuspec;
        using (var stream = nuspecEntry.Open())
        {
            nuspec = XDocument.Load(stream);
        }
        var ns = nuspec.Root!.GetDefaultNamespace();
        var metadata = nuspec.Root.Element(ns + "metadata")!;
        string? Value(string name) => metadata.Element(ns + name)?.Value;

        var id = Value("id")!;
        var version = Value("version")!;
        var license = Value("license");
        if (string.IsNullOrWhiteSpace(license))
        {
            // Refused rather than emitted as null. The install confirmation states the licence,
            // and a catalog that sometimes omits it produces a dialog with a blank field -
            // which teaches administrators that the field is not worth reading.
            Console.Error.WriteLine($"{id} {version} has no licence in its .nuspec. Plugin packages must state one.");
            return null;
        }

        // Extract to a temporary directory: the plugin's assembly has to be loadable, and its own
        // dependencies alongside it, to ask it what it declares.
        var staging = Path.Combine(Path.GetTempPath(), "agp-catalog-" + Guid.NewGuid().ToString("N"));
        try
        {
            Directory.CreateDirectory(staging);
            foreach (var file in archive.Entries.Where(e =>
                         e.FullName.StartsWith("plugin/", StringComparison.OrdinalIgnoreCase) && !e.FullName.EndsWith('/')))
            {
                var target = Path.Combine(staging, file.FullName["plugin/".Length..]);
                Directory.CreateDirectory(Path.GetDirectoryName(target)!);
                file.ExtractToFile(target, overwrite: true);
            }

            var assemblyPath = Path.Combine(staging, id + ".dll");
            if (!File.Exists(assemblyPath))
            {
                Console.Error.WriteLine($"{id} {version} contains no {id}.dll.");
                return null;
            }

            var declared = ReadDeclaration(assemblyPath);
            if (declared is null)
            {
                return null;
            }

            // The frontend half's own manifest, when there is one. Its `sdk` is the range the
            // BUNDLE was built against, which is a different contract from the backend's.
            var webManifest = Path.Combine(staging, "web", "plugin.json");
            JsonNode? web = File.Exists(webManifest) ? JsonNode.Parse(File.ReadAllText(webManifest)) : null;

            var plugin = new JsonObject
            {
                ["id"] = id,
                ["backendPlugin"] = declared.Name,
                ["name"] = declared.Name,
                ["summary"] = Value("description") ?? "",
                ["source"] = "https://github.com/agileplanner/AgilePlanner.Plugins",
            };

            var versionEntry = new JsonObject
            {
                ["version"] = version,
                // Derived from what the assembly was COMPILED against, which is exactly what the
                // host's load-time gate compares. Anything else could disagree with it.
                ["sdk"] = $"^{declared.SdkMajor}",
                ["license"] = new JsonObject { ["expression"] = license },
                ["published"] = DateTime.UtcNow.ToString("O", CultureInfo.InvariantCulture),
                ["feed"] = "default",
                // Of the package as published, so the installer can refuse a body that is not this.
                ["integrity"] = Integrity(packagePath),
                ["capabilities"] = new JsonObject
                {
                    ["required"] = new JsonArray(declared.Required.Select(c => (JsonNode)c!).ToArray()),
                    ["optional"] = new JsonArray(declared.Optional.Select(c => (JsonNode)c!).ToArray()),
                    ["requiresSystemActor"] = declared.RequiresSystemActor,
                    ["rationale"] = declared.Rationale,
                },
                ["hasFrontend"] = web is not null,
                ["frontendSdk"] = web?["sdk"]?.GetValue<string>(),
                // Owning tables means migrations run on first start, which an administrator
                // deciding whether to install is entitled to know.
                ["ownsTables"] = declared.OwnsTables,
                ["deprecated"] = false,
            };

            return (id, plugin, versionEntry);
        }
        finally
        {
            if (Directory.Exists(staging))
            {
                try { Directory.Delete(staging, recursive: true); } catch { /* temp dir */ }
            }
        }
    }

    private record Declaration(
        string Name, IReadOnlyList<string> Required, IReadOnlyList<string> Optional,
        bool RequiresSystemActor, string? Rationale, int SdkMajor, bool OwnsTables);

    /// <summary>
    /// Loads the plugin and reads what it declares.
    ///
    /// Its own load context, isolated like the host's, so several plugins can be described in one
    /// run without their private dependencies colliding. The SDK itself resolves from THIS
    /// process - the same deferral the host does - so the interfaces unify and the cast works.
    /// </summary>
    private static Declaration? ReadDeclaration(string assemblyPath)
    {
        try
        {
            var context = new DescribeContext(assemblyPath);
            var assembly = context.LoadFromAssemblyPath(assemblyPath);

            // GetTypes() throws if ANY type in the assembly fails to resolve, and a plugin's
            // controllers routinely reference things this tool has no reason to load. Only the
            // entry point matters, so a partial load is enough.
            Type[] types;
            try { types = assembly.GetTypes(); }
            catch (ReflectionTypeLoadException partial) { types = partial.Types.Where(t => t is not null).ToArray()!; }

            var type = types.FirstOrDefault(t =>
                typeof(IAgilePlannerPlugin).IsAssignableFrom(t) && !t.IsAbstract && !t.IsInterface);
            if (type is null)
            {
                Console.Error.WriteLine($"{Path.GetFileName(assemblyPath)} has no IAgilePlannerPlugin.");
                return null;
            }

            var plugin = (IAgilePlannerPlugin)Activator.CreateInstance(type)!;
            var capabilities = (plugin as IPluginCapabilityDeclaration)?.Capabilities;

            var references = assembly.GetReferencedAssemblies();
            var sdkMajor = references.FirstOrDefault(r => r.Name == "AgilePlanner.PluginSdk")?.Version?.Major ?? 1;
            var ownsTables = references.Any(r => r.Name == "AgilePlanner.PluginSdk.Data");

            return new Declaration(
                plugin.Name,
                capabilities?.Required ?? [],
                capabilities?.Optional ?? [],
                capabilities?.RequiresSystemActor ?? false,
                capabilities?.Rationale,
                sdkMajor,
                ownsTables);
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"Could not read {Path.GetFileName(assemblyPath)}: {ex.Message}");
            return null;
        }
    }

    /// <summary>
    /// Loads a plugin for INSPECTION, which is a weaker requirement than the host's.
    ///
    /// The host defers Microsoft.* to itself so DbContext and provider types unify with its own.
    /// This tool unifies nothing but the contract - it only has to reach
    /// <see cref="IAgilePlannerPlugin"/> - and deferring the same set here meant a data-owning
    /// plugin failed to load because this process has no EF Core. So only the AgilePlanner
    /// contract assemblies defer; everything else comes from the plugin's own folder, and falls
    /// back to the default context when its deps.json does not name it.
    /// </summary>
    private sealed class DescribeContext(string pluginPath) : AssemblyLoadContext(isCollectible: false)
    {
        private readonly AssemblyDependencyResolver _resolver = new(pluginPath);

        protected override Assembly? Load(AssemblyName name)
        {
            if (name.Name is "AgilePlanner.PluginSdk" or "AgilePlanner.PluginSdk.Data" or "AgilePlanner.Dtos")
            {
                return null;
            }
            var path = _resolver.ResolveAssemblyToPath(name);
            return path is null ? null : LoadFromAssemblyPath(path);
        }
    }

    /// <summary>
    /// sha384, matching the format the frontend plugin manifests already use.
    /// </summary>
    private static string Integrity(string path)
        => "sha384-" + Convert.ToBase64String(SHA384.HashData(File.ReadAllBytes(path)));
}

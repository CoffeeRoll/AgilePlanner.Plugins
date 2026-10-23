using AgilePlanner.Plugins.Gitea;
using AgilePlanner.Plugins.Jenkins;
using AgilePlanner.Plugins.PlanningPoker;
using AgilePlanner.Plugins.Triage;
using AgilePlanner.Plugins.WikiJs;
using AgilePlanner.PluginSdk;
using Microsoft.AspNetCore.Mvc;
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text.Json;
using System.Text.RegularExpressions;
using Xunit;

namespace AgilePlanner.Plugins.Tests;

/// <summary>
/// What each plugin's backend says against what its catalog has (Specs/Internationalization.md 4):
/// the codes it refuses with, and the labels the host draws for it.
/// </summary>
/// <remarks>
/// The other half of tests/i18n/catalogs.test.ts, which leaves the <c>settings</c>, <c>fields</c> and
/// <c>errors</c> keys to this class because only the backend knows which ones there should be. A
/// missing entry shows the backend's English, so nothing breaks on screen, which is exactly why it
/// needs a test to be seen.
/// </remarks>
public partial class PluginTextTests
{
    private static readonly Assembly[] PluginAssemblies =
    [
        typeof(GiteaPlugin).Assembly,
        typeof(JenkinsPlugin).Assembly,
        typeof(PlanningPokerPlugin).Assembly,
        typeof(TriagePlugin).Assembly,
        typeof(WikiJsPlugin).Assembly,
    ];

    public static TheoryData<string> Packages() => [.. PluginAssemblies.Select(PackageId)];

    /// <summary>
    /// Guards the guard: a plugin added to the repository and not here would be checked by nothing.
    /// </summary>
    [Fact]
    public void Every_plugin_in_the_repository_is_checked()
    {
        var onDisk = Directory.GetDirectories(RepoRoot())
            .SelectMany(dir => Directory.GetFiles(dir, "AgilePlanner.Plugins.*.csproj"))
            .Select(Path.GetFileNameWithoutExtension)
            .Where(name => name != "AgilePlanner.Plugins.Tests")
            .Order();

        Assert.Equal(onDisk, PluginAssemblies.Select(PackageId).Order());
    }

    // ------------------------------------------------------------------ codes

    [Theory]
    [MemberData(nameof(Packages))]
    public void Every_code_is_the_package_id_and_a_name_declared_once(string package)
    {
        var declared = DeclaredErrors(package);

        Assert.All(declared, e => Assert.Matches($"^{Regex.Escape(package)}:[a-z][A-Za-z0-9]*$", e.Error.Code));
        var repeated = declared
            .GroupBy(e => e.Error.Code)
            .Where(g => g.Count() > 1)
            .Select(g => $"{g.Key} ({string.Join(", ", g.Select(e => e.Factory))})");
        Assert.Empty(repeated);
    }

    [Theory]
    [MemberData(nameof(Packages))]
    public void Every_code_has_a_sentence_in_the_catalog_and_every_sentence_a_code(string package)
    {
        var codes = DeclaredErrors(package).Select(e => Name(e.Error.Code)).ToHashSet();
        var sentences = ErrorSentences(package);

        var missing = codes.Except(sentences.Keys).Order().ToList();
        var orphaned = sentences.Keys.Except(codes).Order().ToList();

        Assert.True(missing.Count == 0,
            $"These codes have no errors.<name> in {package}'s locales/en-US.json, so the reader gets "
                + "the server's English: " + string.Join(", ", missing));
        Assert.True(orphaned.Count == 0,
            $"These errors.* entries in {package}'s catalog have no code, so nothing shows them: "
                + string.Join(", ", orphaned));
    }

    /// <summary>
    /// A sentence naming a value the server does not send prints its placeholder, and a plural sent
    /// no count is one i18next cannot choose a form for.
    /// </summary>
    [Theory]
    [MemberData(nameof(Packages))]
    public void Every_sentence_is_sent_the_values_it_names(string package)
    {
        var sentences = ErrorSentences(package);
        var gaps = new List<string>();
        foreach (var (factory, error) in DeclaredErrors(package))
        {
            if (!sentences.TryGetValue(Name(error.Code), out var forms))
            {
                continue; // The test above reports it.
            }
            var named = forms.SelectMany(f => Placeholder().Matches(f.Text).Select(m => m.Groups[1].Value));
            if (forms.Any(f => f.IsPlural))
            {
                named = named.Append("count");
            }
            gaps.AddRange(named.Distinct()
                .Where(name => !error.Args.ContainsKey(name))
                .Select(name => $"{factory} does not send '{name}'"));
        }

        Assert.True(gaps.Count == 0, string.Join("; ", gaps));
    }

    // ----------------------------------------------------------------- labels

    /// <summary>
    /// The host draws a plugin's settings form from its declaration, and reads every word on it
    /// from <c>settings.&lt;field&gt;</c> in the plugin's catalog.
    /// </summary>
    [Theory]
    [MemberData(nameof(Packages))]
    public void Every_settings_label_the_host_shows_is_in_the_catalog(string package)
    {
        var expected = SettingsFields(package).SelectMany(field => new[] { $"settings.{field.Key}.label" }
            .Concat(field.Help is null ? [] : [$"settings.{field.Key}.help"])
            .Concat((field.Options ?? []).Select(option => $"settings.{field.Key}.options.{option}")));

        AssertCatalogHasExactly(package, "settings.", expected);
    }

    /// <summary>
    /// The same for the fields a plugin adds to a work item, under <c>fields</c>, with the heading
    /// the card editor shows above them as <c>fields.title</c>.
    /// </summary>
    [Theory]
    [MemberData(nameof(Packages))]
    public void Every_card_field_label_the_host_shows_is_in_the_catalog(string package)
    {
        var contributors = CardFieldContributors(package);
        Assert.True(contributors.Count <= 1, $"{package} has more than one card field contributor, and one fields.title.");

        var expected = contributors.SelectMany(c => new[] { "fields.title" }.Concat(c.Fields.SelectMany(field =>
            new[] { $"fields.{field.Key}.label" }
                .Concat(field.Placeholder is null ? [] : [$"fields.{field.Key}.placeholder"])
                .Concat((field.Options ?? []).Select(option => $"fields.{field.Key}.options.{option}")))));

        AssertCatalogHasExactly(package, "fields.", expected);
    }

    // ---------------------------------------------------------------- refusals

    /// <summary>
    /// A refusal is ProblemDetails with a code, sent by <c>Invalid</c> or <c>Problem(ApiError, status)</c>.
    /// <c>BadRequest("...")</c> still reaches the reader, but only ever in English, and in a shape the
    /// web client reads as a bare string.
    /// </summary>
    /// <remarks>
    /// Read from the IL, as core's ErrorShapeTests does, and every method of a controller is read: a
    /// private helper such as a readiness check is where a 503 was written, and an async action's
    /// body lives in a compiler-generated nested type.
    /// </remarks>
    [Fact]
    public void No_plugin_controller_refuses_with_a_bare_string()
    {
        // Abstract ones too: Jenkins answers its 503 from the base class its controllers share.
        var controllers = PluginAssemblies
            .SelectMany(a => a.GetTypes())
            .Where(t => typeof(ControllerBase).IsAssignableFrom(t))
            .ToList();
        // A scan that finds no controllers passes, whatever they send.
        Assert.True(controllers.Count(t => !t.IsAbstract) >= 7, $"Found only {controllers.Count} plugin controllers.");

        var offenders = controllers
            .SelectMany(t => new[] { t }.Concat(t.GetNestedTypes(BindingFlags.NonPublic | BindingFlags.Public)))
            .SelectMany(t => t.GetMethods(Declared).Cast<MethodBase>())
            .Where(m => Invokes(m, BareRefusal))
            .Select(m => $"{m.DeclaringType!.FullName}.{m.Name}")
            .Distinct()
            .Order()
            .ToList();

        Assert.True(offenders.Count == 0,
            "These answer with BadRequest, or NotFound or StatusCode carrying a value, instead of "
                + "Invalid(ApiError) or Problem(ApiError, status): " + string.Join(", ", offenders));
    }

    /// <summary>
    /// <c>BadRequest</c> in any form, and the other results when they carry a body: a bare
    /// <c>NotFound()</c> has nothing to translate.
    /// </summary>
    private static bool BareRefusal(MethodBase called) =>
        called.DeclaringType == typeof(ControllerBase)
        && (called.Name == "BadRequest"
            || (called.Name is "NotFound" or "Conflict" or "UnprocessableEntity" && called.GetParameters().Length > 0)
            || (called.Name == "StatusCode" && called.GetParameters().Length > 1));

    // ----------------------------------------------------------------- helpers

    private const BindingFlags Declared =
        BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Static | BindingFlags.DeclaredOnly;

    private static string PackageId(Assembly assembly) => assembly.GetName().Name!;

    private static Assembly AssemblyOf(string package) => PluginAssemblies.Single(a => PackageId(a) == package);

    /// <summary>The name after a code's package id: <c>queueFull</c> in <c>AgilePlanner.Plugins.Triage:queueFull</c>.</summary>
    private static string Name(string code) => code[(code.IndexOf(':') + 1)..];

    /// <summary>
    /// Every factory in the plugin that returns an <see cref="ApiError"/>, called with stand-in
    /// arguments. What is checked is the code and the names of the values sent with it, and neither
    /// depends on the values.
    /// </summary>
    private static List<(string Factory, ApiError Error)> DeclaredErrors(string package) =>
        AssemblyOf(package).GetTypes()
            .SelectMany(t => t.GetMethods(BindingFlags.Public | BindingFlags.Static | BindingFlags.DeclaredOnly))
            .Where(m => m.ReturnType == typeof(ApiError))
            .Select(m => (
                $"{m.DeclaringType!.Name}.{m.Name}",
                (ApiError)m.Invoke(null, m.GetParameters().Select(p => StandIn(p.ParameterType)).ToArray())!))
            .ToList();

    private static object? StandIn(Type type) =>
        type == typeof(string) ? "x" : type.IsValueType ? Activator.CreateInstance(type) : null;

    private static IReadOnlyList<PluginSettingField> SettingsFields(string package) =>
        [.. Instances<IPluginSettingsDeclaration>(package).SelectMany(d => d.Settings.Fields)];

    private static IReadOnlyList<ICardFieldContributor> CardFieldContributors(string package) =>
        Instances<ICardFieldContributor>(package);

    /// <summary>
    /// Each type in the plugin implementing <typeparamref name="T"/>, constructed. One that cannot be
    /// constructed without its dependencies fails the test rather than being skipped, which would
    /// leave its labels unchecked.
    /// </summary>
    private static List<T> Instances<T>(string package) =>
        AssemblyOf(package).GetTypes()
            .Where(t => typeof(T).IsAssignableFrom(t) && t is { IsAbstract: false, IsInterface: false })
            .Select(t => (T)(Activator.CreateInstance(t)
                ?? throw new InvalidOperationException($"{t.Name} could not be constructed.")))
            .ToList();

    /// <summary>
    /// The catalog's keys under <paramref name="prefix"/> are exactly <paramref name="expected"/>: none
    /// missing, so the reader gets their language, and none extra, so a translator is paid for nothing.
    /// </summary>
    private static void AssertCatalogHasExactly(string package, string prefix, IEnumerable<string> expected)
    {
        var want = expected.ToHashSet();
        var have = CatalogEntries(package).Select(e => e.Key).Where(k => k.StartsWith(prefix, StringComparison.Ordinal)).ToHashSet();

        var missing = want.Except(have).Order().ToList();
        var extra = have.Except(want).Order().ToList();
        Assert.True(missing.Count == 0,
            $"{package}'s backend declares these and its catalog lacks them, so the host shows them in "
                + "English: " + string.Join(", ", missing));
        Assert.True(extra.Count == 0,
            $"{package}'s catalog has these and its backend declares nothing they label: " + string.Join(", ", extra));
    }

    /// <summary>The <c>errors.*</c> sentences by name: one, or a plural's forms.</summary>
    private static Dictionary<string, List<(string Text, bool IsPlural)>> ErrorSentences(string package) =>
        CatalogEntries(package)
            .Where(e => e.Key.StartsWith("errors.", StringComparison.Ordinal))
            .GroupBy(e => PluralForm().Replace(e.Key["errors.".Length..], ""))
            .ToDictionary(g => g.Key, g => g.Select(e => (e.Text, PluralForm().IsMatch(e.Key))).ToList());

    /// <summary>Every string in the plugin's en-US catalog, by its dotted key.</summary>
    private static List<(string Key, string Text)> CatalogEntries(string package)
    {
        var dir = Directory.GetDirectories(RepoRoot())
            .Single(d => File.Exists(Path.Combine(d, package + ".csproj")));
        var file = Path.Combine(dir, "locales", "en-US.json");
        Assert.True(File.Exists(file), $"{package} has no locales/en-US.json.");

        using var catalog = JsonDocument.Parse(File.ReadAllText(file));
        var entries = new List<(string Key, string Text)>();
        Flatten(catalog.RootElement, "", entries);
        return entries;
    }

    private static void Flatten(JsonElement node, string prefix, List<(string Key, string Text)> into)
    {
        foreach (var property in node.EnumerateObject())
        {
            var key = prefix.Length == 0 ? property.Name : $"{prefix}.{property.Name}";
            if (property.Value.ValueKind == JsonValueKind.Object)
            {
                Flatten(property.Value, key, into);
            }
            else
            {
                into.Add((key, property.Value.GetString()!));
            }
        }
    }

    private static string RepoRoot()
    {
        for (var dir = new DirectoryInfo(AppContext.BaseDirectory); dir is not null; dir = dir.Parent)
        {
            if (File.Exists(Path.Combine(dir.FullName, "Directory.Build.props")))
            {
                return dir.FullName;
            }
        }
        throw new InvalidOperationException("No Directory.Build.props above the test output.");
    }

    /// <summary>
    /// Whether a method body calls anything <paramref name="match"/> accepts. Walks the bytes rather
    /// than decoding instructions, as core's ErrorShapeTests does: a byte that only looks like a call
    /// resolves to nothing and is skipped, so a hit means something and a miss is not an error.
    /// </summary>
    private static bool Invokes(MethodBase method, Func<MethodBase, bool> match)
    {
        var il = method.GetMethodBody()?.GetILAsByteArray();
        if (il is null)
        {
            return false;
        }

        for (var i = 0; i < il.Length - 4; i++)
        {
            // call (0x28) and callvirt (0x6F) are each followed by a 4-byte metadata token.
            if (il[i] != 0x28 && il[i] != 0x6F)
            {
                continue;
            }
            try
            {
                var called = method.Module.ResolveMethod(
                    BitConverter.ToInt32(il, i + 1),
                    method.DeclaringType?.GetGenericArguments(),
                    method.IsGenericMethod ? method.GetGenericArguments() : null);
                if (called is not null && match(called))
                {
                    return true;
                }
            }
            catch (ArgumentException)
            {
                // Not a method token: operand data that happened to hold the opcode's byte.
            }
        }
        return false;
    }

    /// <summary>i18next's plural suffixes: a plural is stored as <c>x_one</c> and <c>x_other</c>.</summary>
    [GeneratedRegex("_(?:zero|one|two|few|many|other)$")]
    private static partial Regex PluralForm();

    /// <summary>The name of a value a sentence prints: <c>count</c> in <c>{{count}}</c>.</summary>
    [GeneratedRegex(@"\{\{\s*(\w+)")]
    private static partial Regex Placeholder();
}

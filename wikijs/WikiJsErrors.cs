using AgilePlanner.PluginSdk;

namespace AgilePlanner.Plugins.WikiJs;

/// <summary>
/// What publishing a requirement's wiki page can be refused for.
/// </summary>
/// <remarks>
/// A code is this plugin's package id, a colon, and a name. The web client reads the sentence from
/// the plugin's own catalog, <c>errors.&lt;name&gt;</c> in <c>locales/en-US.json</c>, and shows the
/// English here when it has none (Specs/Internationalization.md 2.4).
/// </remarks>
public static class WikiJsErrors
{
    private const string Plugin = "AgilePlanner.Plugins.WikiJs:";

    public static ApiError DisabledForProject() => new(
        Plugin + "disabledForProject",
        "The Wiki.js plugin is disabled for this project.");

    public static ApiError RequirementRefShape() => new(
        Plugin + "requirementRefShape",
        "RequirementRef must look like REQ-7.");

    public static ApiError RequirementNotFound(string requirementRef) => new(
        Plugin + "requirementNotFound",
        $"No requirement {requirementRef} in this project.",
        ("ref", requirementRef));

    public static ApiError WikiUnreachable() => new(
        Plugin + "wikiUnreachable",
        "The Wiki.js integration is not configured or the wiki is unreachable.");
}

using AgilePlanner.PluginSdk;

namespace AgilePlanner.Plugins.Jenkins;

/// <summary>
/// What the pipelines endpoints can be refused for, and why they can be unavailable.
/// </summary>
/// <remarks>
/// A code is this plugin's package id, a colon, and a name. The web client reads the sentence from
/// the plugin's own catalog, <c>errors.&lt;name&gt;</c> in <c>locales/en-US.json</c>, and shows the
/// English here when it has none (Specs/Internationalization.md 2.4). What a run reports is in
/// <see cref="JenkinsRunMessages"/>.
/// </remarks>
public static class JenkinsErrors
{
    private const string Plugin = "AgilePlanner.Plugins.Jenkins:";

    public static ApiError DisabledForProject() => new(
        Plugin + "disabledForProject",
        "The Jenkins plugin is disabled for this project.");

    public static ApiError NothingResolved() => new(
        Plugin + "nothingResolved",
        "Nothing could resolve that input. Try a Jenkins/Gitea/Wiki.js URL, a ref like AGP-42 / "
            + "REQ-7 / PL-3, or any http(s) link.");

    /// <summary>
    /// A 503 while the plugin's schema migrates, a brief window as the host starts.
    /// </summary>
    public static ApiError StoragePreparing() => new(
        Plugin + "storagePreparing",
        "The Pipelines plugin is still preparing its storage - try again in a moment.");

    /// <summary>
    /// A 503 for good: the migration failed. Its error is the database's, passed on as given.
    /// </summary>
    public static ApiError StorageFailed(string error) => new(
        Plugin + "storageFailed",
        $"The Pipelines plugin is unavailable (schema migration failed): {error}",
        ("error", error));
}

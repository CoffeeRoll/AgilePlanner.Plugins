using AgilePlanner.PluginSdk;

namespace AgilePlanner.Plugins.PlanningPoker;

/// <summary>
/// What a poker room can be refused for, and why its endpoints can be unavailable.
/// </summary>
/// <remarks>
/// A code is this plugin's package id, a colon, and a name. The web client reads the sentence from
/// the plugin's own catalog, <c>errors.&lt;name&gt;</c> in <c>locales/en-US.json</c>, and shows the
/// English here when it has none (Specs/Internationalization.md 2.4).
/// </remarks>
public static class PokerErrors
{
    private const string Plugin = "AgilePlanner.Plugins.PlanningPoker:";

    /// <summary>
    /// A 503 while the plugin's schema migrates, a brief window as the host starts.
    /// </summary>
    public static ApiError StoragePreparing() => new(
        Plugin + "storagePreparing",
        "Planning poker is still preparing its storage - try again in a moment.");

    /// <summary>
    /// A 503 for good: the migration failed. Its error is the database's, passed on as given.
    /// </summary>
    public static ApiError StorageFailed(string error) => new(
        Plugin + "storageFailed",
        $"Planning poker is unavailable (schema migration failed): {error}",
        ("error", error));

    public static ApiError TaskNotSelectable() => new(
        Plugin + "taskNotSelectable",
        "The task must exist in this project and the session must be open.");

    public static ApiError VoteNotAccepted() => new(
        Plugin + "voteNotAccepted",
        "Voting needs an open session with a selected task and a value from the deck.");

    public static ApiError NothingToApply() => new(
        Plugin + "nothingToApply",
        "The session must be open with a task selected.");
}

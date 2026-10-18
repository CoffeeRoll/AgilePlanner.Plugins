using AgilePlanner.PluginSdk;

namespace AgilePlanner.Plugins.Gitea;

/// <summary>
/// What listing branches, or creating one from a task, can be refused for.
/// </summary>
/// <remarks>
/// A code is this plugin's package id, a colon, and a name. The web client reads the sentence from
/// the plugin's own catalog, <c>errors.&lt;name&gt;</c> in <c>locales/en-US.json</c>, and shows the
/// English here when it has none (Specs/Internationalization.md 2.4).
/// </remarks>
public static class GiteaErrors
{
    private const string Plugin = "AgilePlanner.Plugins.Gitea:";

    public static ApiError ProviderNotEnabled() => new(
        Plugin + "providerNotEnabled",
        "No such repository provider is enabled for this project.");

    public static ApiError BranchNameRequired() => new(
        Plugin + "branchNameRequired",
        "A branch name and a source branch are required.");

    public static ApiError BranchNotCreated() => new(
        Plugin + "branchNotCreated",
        "The branch couldn't be created.");

    public static ApiError RepositoryNameShape() => new(
        Plugin + "repositoryNameShape",
        "The repository name must look like owner/repo.");

    public static ApiError NotConfigured() => new(
        Plugin + "notConfigured",
        "The Gitea integration is not configured.");

    public static ApiError CredentialsRejected() => new(
        Plugin + "credentialsRejected",
        "Gitea rejected the request: branch creation needs credentials - configure "
            + "ResourceProviders__Gitea__Token or __Username/__Password.");

    public static ApiError RepositoryNotFound(string repository) => new(
        Plugin + "repositoryNotFound",
        $"Gitea couldn't find {repository} (or the configured credentials can't see it).",
        ("repository", repository));

    public static ApiError BranchExists(string branch, string repository) => new(
        Plugin + "branchExists",
        $"A branch named \"{branch}\" already exists in {repository}.",
        ("branch", branch),
        ("repository", repository));

    /// <summary>
    /// Any other answer from Gitea. Its status is passed on as Gitea gave it.
    /// </summary>
    public static ApiError GiteaStatus(int status) => new(
        Plugin + "giteaStatus",
        $"Gitea answered {status}.",
        ("status", status));

    public static ApiError Unreachable() => new(
        Plugin + "unreachable",
        "Gitea is unreachable.");
}

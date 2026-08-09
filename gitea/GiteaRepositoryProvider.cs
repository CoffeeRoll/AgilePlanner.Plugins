using AgilePlanner.PluginSdk;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using System.Threading;
using System.Threading.Tasks;

namespace AgilePlanner.Plugins.Gitea;

/// <summary>
/// Source-control capability of the Gitea plugin: lists the repositories and branches the
/// configured token can see and creates branches (the "create branch from a task" flow).
/// Like the resource provider, everything degrades to empty/null when Gitea is down.
/// </summary>
public class GiteaRepositoryProvider(
    IOptions<GiteaOptions> _options,
    IHttpClientFactory _httpFactory,
    ILogger<GiteaRepositoryProvider> _logger) : IRepositoryProvider
{
    public string Key => GiteaResourceProvider.ProviderKey;
    public string DisplayName => "Gitea";

    private GiteaOptions Config => _options.Value;

    private string? PublicBase => (Config.PublicUrl ?? Config.BaseUrl)?.TrimEnd('/');

    public async Task<IReadOnlyList<RepositoryInfo>> ListRepositoriesAsync(CancellationToken ct)
    {
        var data = await GetJsonAsync("api/v1/repos/search?limit=50", ct) as JsonObject;
        var repos = new List<RepositoryInfo>();
        foreach (var item in data?["data"] as JsonArray ?? [])
        {
            var fullName = item?["full_name"]?.GetValue<string>();
            if (fullName is null)
            {
                continue;
            }
            repos.Add(new RepositoryInfo
            {
                FullName = fullName,
                DefaultBranch = item?["default_branch"]?.GetValue<string>(),
                HtmlUrl = item?["html_url"]?.GetValue<string>(),
                CloneUrl = RewriteCloneUrl(item?["clone_url"]?.GetValue<string>()),
            });
        }
        return repos.OrderBy(r => r.FullName, StringComparer.OrdinalIgnoreCase).ToList();
    }

    public async Task<IReadOnlyList<string>> ListBranchesAsync(string repoFullName, CancellationToken ct)
    {
        var (owner, repo) = Split(repoFullName);
        if (owner is null)
        {
            return [];
        }
        var array = await GetJsonAsync(
            $"api/v1/repos/{Uri.EscapeDataString(owner)}/{Uri.EscapeDataString(repo!)}/branches?limit=100", ct) as JsonArray;
        return (array ?? [])
            .Select(b => b?["name"]?.GetValue<string>())
            .Where(n => n is not null)
            .Select(n => n!)
            .ToList();
    }

    public async Task<BranchCreationResult> CreateBranchAsync(string repoFullName, string newBranch, string fromBranch, CancellationToken ct)
    {
        var (owner, repo) = Split(repoFullName);
        if (owner is null)
        {
            return BranchCreationResult.Fail("The repository name must look like owner/repo.");
        }
        if (string.IsNullOrWhiteSpace(Config.BaseUrl))
        {
            return BranchCreationResult.Fail("The Gitea integration is not configured.");
        }
        try
        {
            var client = _httpFactory.CreateClient("resource-provider");
            using var request = new HttpRequestMessage(
                HttpMethod.Post,
                new Uri(new Uri(Config.BaseUrl.TrimEnd('/') + "/"),
                    $"api/v1/repos/{Uri.EscapeDataString(owner)}/{Uri.EscapeDataString(repo!)}/branches"));
            Authorize(request);
            request.Content = JsonContent.Create(new Dictionary<string, string>
            {
                // old_branch_name is the widely supported field (old_ref_name is newer).
                ["new_branch_name"] = newBranch,
                ["old_branch_name"] = fromBranch,
            });
            using var response = await client.SendAsync(request, ct);
            if (!response.IsSuccessStatusCode)
            {
                _logger.LogInformation("Gitea branch create failed ({Status}) for {Repo}", response.StatusCode, repoFullName);
                return BranchCreationResult.Fail((int)response.StatusCode switch
                {
                    401 or 403 =>
                        "Gitea rejected the request: branch creation needs credentials — configure ResourceProviders__Gitea__Token or __Username/__Password.",
                    404 => $"Gitea couldn't find {repoFullName} (or the configured credentials can't see it).",
                    409 => $"A branch named \"{newBranch}\" already exists in {repoFullName}.",
                    var code => $"Gitea answered {code}.",
                });
            }
            var json = JsonNode.Parse(await response.Content.ReadAsStringAsync(ct));
            var name = json?["name"]?.GetValue<string>() ?? newBranch;
            return BranchCreationResult.Ok(new CreatedBranch
            {
                Name = name,
                Url = PublicBase is null
                    ? null
                    : $"{PublicBase}/{owner}/{repo}/src/branch/{Uri.EscapeDataString(name).Replace("%2F", "/")}",
            });
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            _logger.LogInformation("Gitea branch create unavailable: {Message}", ex.Message);
            return BranchCreationResult.Fail("Gitea is unreachable.");
        }
    }

    /// <summary>Token wins; else basic auth from Username/Password (the companion stack wires
    /// the Gitea admin's) — Gitea's API accepts either, and writes always need one.</summary>
    private void Authorize(HttpRequestMessage request)
    {
        if (!string.IsNullOrWhiteSpace(Config.Token))
        {
            request.Headers.TryAddWithoutValidation("Authorization", $"token {Config.Token}");
        }
        else if (!string.IsNullOrWhiteSpace(Config.Username) && !string.IsNullOrWhiteSpace(Config.Password))
        {
            var basic = Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes($"{Config.Username}:{Config.Password}"));
            request.Headers.TryAddWithoutValidation("Authorization", $"Basic {basic}");
        }
    }

    /// <summary>Gitea advertises clone URLs on its browser-facing ROOT_URL (localhost from a
    /// CI container's perspective); rebase them onto the CI-reachable address when one is
    /// configured, keeping the repository path.</summary>
    private string? RewriteCloneUrl(string? cloneUrl)
    {
        if (cloneUrl is null ||
            string.IsNullOrWhiteSpace(Config.CloneUrlBase) ||
            !Uri.TryCreate(cloneUrl, UriKind.Absolute, out var uri))
        {
            return cloneUrl;
        }
        return Config.CloneUrlBase.TrimEnd('/') + uri.PathAndQuery;
    }

    private static (string? Owner, string? Repo) Split(string fullName)
    {
        var parts = fullName.Split('/', StringSplitOptions.RemoveEmptyEntries);
        return parts.Length == 2 ? (parts[0], parts[1]) : (null, null);
    }

    private async Task<JsonNode?> GetJsonAsync(string apiPath, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(Config.BaseUrl))
        {
            return null;
        }
        try
        {
            var client = _httpFactory.CreateClient("resource-provider");
            using var request = new HttpRequestMessage(
                HttpMethod.Get, new Uri(new Uri(Config.BaseUrl.TrimEnd('/') + "/"), apiPath));
            Authorize(request);
            using var response = await client.SendAsync(request, ct);
            return response.IsSuccessStatusCode
                ? JsonNode.Parse(await response.Content.ReadAsStringAsync(ct))
                : null;
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            _logger.LogInformation("Gitea unavailable: {Message}", ex.Message);
            return null;
        }
    }
}

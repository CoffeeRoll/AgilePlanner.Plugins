using AgilePlanner.PluginSdk;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Threading;
using System.Threading.Tasks;

namespace AgilePlanner.Plugins.Gitea;

/// <summary>
/// Resolves Gitea URLs (pull requests, issues, commits, repositories) pasted from the
/// companion Gitea instance. Claims only URLs whose host matches the configured
/// BaseUrl/PublicUrl. Metadata (title, open/merged/closed state) is enriched through
/// Gitea's REST API when reachable and cached on the ref; when Gitea is down the ref is
/// still created from the URL alone, so referencing never depends on Gitea being up.
/// </summary>
public class GiteaResourceProvider(
    IOptions<GiteaOptions> _options,
    IPluginSettings<GiteaPlugin> _settings,
    IHttpClientFactory _httpFactory,
    ILogger<GiteaResourceProvider> _logger) : IResourceProvider
{
    public const string ProviderKey = "gitea";

    public string Key => ProviderKey;
    public string DisplayName => "Gitea";
    public int Priority => 20;
    public IReadOnlyList<string> Kinds => ["pull-request", "issue", "commit", "branch", "repository"];
    public string InputHint => "A Gitea URL: pull request, issue, commit, or repository";

    /// <summary>
    /// Configuration as stored settings resolve it, once <see cref="PrepareAsync"/> has run.
    ///
    /// Null until then, and the bound options are the fallback — so a code path that reaches a
    /// synchronous member without preparing behaves exactly as this provider did before settings
    /// existed, rather than behaving as if nothing is configured.
    /// </summary>
    private GiteaOptions? _resolved;

    private ProviderEndpointOptions Config => _resolved ?? _options.Value;

    /// <summary>
    /// Reads this plugin's settings for the request. The schema (GiteaPlugin.Settings) declares a
    /// ConfigurationKey for each field, so resolution already falls back to
    /// <c>ResourceProviders__Gitea__*</c> — an install that has never opened the settings page sees
    /// no change at all.
    /// </summary>
    public async Task PrepareAsync(CancellationToken ct)
    {
        if (_resolved is not null)
        {
            return; // once per request is enough; this is a scoped service
        }

        var values = await _settings.GetAllAsync(ct: ct);
        _resolved = new GiteaOptions
        {
            BaseUrl = values.GetValueOrDefault("baseUrl"),
            PublicUrl = values.GetValueOrDefault("publicUrl"),
            CloneUrlBase = values.GetValueOrDefault("cloneUrlBase"),
            Token = values.GetValueOrDefault("token"),
            Username = values.GetValueOrDefault("username"),
            Password = values.GetValueOrDefault("password"),
        };
    }

    public string? PublicBaseUrl => (Config.PublicUrl ?? Config.BaseUrl)?.TrimEnd('/');

    public bool CanResolve(string input) => TryParse(input, out _);

    public async Task<ResourceDescriptor?> ResolveAsync(string input, long projectId, CancellationToken ct)
    {
        await PrepareAsync(ct);
        if (!TryParse(input, out var parsed))
        {
            return null;
        }
        var enriched = await TryEnrichAsync(parsed, ct);
        return enriched ?? Describe(parsed, title: null, status: null, metadataJson: null, synced: false);
    }

    public async Task<ResourceDescriptor?> RefreshAsync(ResourceRefSnapshot current, CancellationToken ct)
    {
        await PrepareAsync(ct);
        return current.Url is not null && TryParse(current.Url, out var parsed)
            ? await TryEnrichAsync(parsed, ct)
            : null;
    }

    /// <summary>Searches Gitea repositories and issues/PRs. Every hit's html_url round-trips
    /// through the same URL parser used for pasted links, so attach always resolves.</summary>
    public async Task<IReadOnlyList<ResourceSearchHit>> SearchAsync(string query, long projectId, CancellationToken ct)
    {
        await PrepareAsync(ct);
        if (string.IsNullOrWhiteSpace(Config.BaseUrl))
        {
            return [];
        }

        var hits = new List<ResourceSearchHit>();
        var q = Uri.EscapeDataString(query.Trim());

        foreach (var item in await GetJsonArrayAsync($"api/v1/repos/search?q={q}&limit=3", "data", ct))
        {
            var url = item?["html_url"]?.GetValue<string>();
            if (url is not null && TryParse(url, out var parsed))
            {
                var title = item?["full_name"]?.GetValue<string>() ?? url;
                hits.Add(new ResourceSearchHit
                {
                    Input = url,
                    Descriptor = Describe(parsed, title, status: null, metadataJson: null, synced: true),
                });
            }
        }

        foreach (var item in await GetJsonArrayAsync($"api/v1/repos/issues/search?q={q}&limit=4", root: null, ct))
        {
            var url = item?["html_url"]?.GetValue<string>();
            if (url is not null && TryParse(url, out var parsed))
            {
                var title = $"#{item?["number"]?.GetValue<long>()} {item?["title"]?.GetValue<string>()}";
                var status = item?["state"]?.GetValue<string>();
                hits.Add(new ResourceSearchHit
                {
                    Input = url,
                    Descriptor = Describe(parsed, title, status, metadataJson: null, synced: true),
                });
            }
        }

        return hits;
    }

    /// <summary>GET a Gitea API endpoint returning an array (or an object with an array under
    /// <paramref name="root"/>); empty on any failure.</summary>
    private async Task<JsonArray> GetJsonArrayAsync(string apiPath, string? root, CancellationToken ct)
    {
        try
        {
            var client = _httpFactory.CreateClient("resource-provider");
            using var request = new HttpRequestMessage(
                HttpMethod.Get, new Uri(new Uri(Config.BaseUrl!.TrimEnd('/') + "/"), apiPath));
            if (!string.IsNullOrWhiteSpace(Config.Token))
            {
                request.Headers.TryAddWithoutValidation("Authorization", $"token {Config.Token}");
            }
            using var response = await client.SendAsync(request, ct);
            if (!response.IsSuccessStatusCode)
            {
                return [];
            }
            var node = JsonNode.Parse(await response.Content.ReadAsStringAsync(ct));
            var array = root is null ? node as JsonArray : node?[root] as JsonArray;
            return array ?? [];
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            _logger.LogInformation("Gitea search unavailable: {Message}", ex.Message);
            return [];
        }
    }

    private sealed record Parsed(string Owner, string Repo, string Kind, string Item, string Url);

    /// <summary>Recognizes {base}/{owner}/{repo}[/pulls|/issues/{n} | /commit/{sha}] URLs
    /// against the configured Gitea host(s).</summary>
    private bool TryParse(string input, out Parsed parsed)
    {
        parsed = default!;
        if (!Uri.TryCreate(input, UriKind.Absolute, out var uri) ||
            (uri.Scheme != "http" && uri.Scheme != "https") ||
            !MatchesConfiguredHost(uri))
        {
            return false;
        }

        var segments = uri.AbsolutePath.Trim('/').Split('/', StringSplitOptions.RemoveEmptyEntries);
        if (segments.Length < 2)
        {
            return false;
        }

        var owner = segments[0];
        var repo = segments[1];
        if (segments.Length == 2)
        {
            parsed = new Parsed(owner, repo, "repository", "", input);
            return true;
        }

        // Branch pages: {owner}/{repo}/src/branch/{name…} (names may contain slashes).
        if (segments.Length > 4 &&
            segments[2].Equals("src", StringComparison.OrdinalIgnoreCase) &&
            segments[3].Equals("branch", StringComparison.OrdinalIgnoreCase))
        {
            var branch = string.Join("/", segments.Skip(4).Select(Uri.UnescapeDataString));
            parsed = new Parsed(owner, repo, "branch", branch, input);
            return true;
        }

        // pulls/issues accept both the plural web path and the singular API-ish form.
        var (section, item) = (segments[2].ToLowerInvariant(), segments.Length > 3 ? segments[3] : "");
        parsed = section switch
        {
            "pulls" or "pull" when item.Length > 0 => new Parsed(owner, repo, "pull-request", item, input),
            "issues" or "issue" when item.Length > 0 => new Parsed(owner, repo, "issue", item, input),
            "commit" or "commits" when item.Length > 0 => new Parsed(owner, repo, "commit", item, input),
            _ => new Parsed(owner, repo, "repository", "", input),
        };
        return true;
    }

    private bool MatchesConfiguredHost(Uri uri)
    {
        foreach (var configured in new[] { Config.BaseUrl, Config.PublicUrl })
        {
            if (!string.IsNullOrWhiteSpace(configured) &&
                Uri.TryCreate(configured, UriKind.Absolute, out var known) &&
                string.Equals(known.Host, uri.Host, StringComparison.OrdinalIgnoreCase) &&
                known.Port == uri.Port)
            {
                return true;
            }
        }
        return false;
    }

    /// <summary>Fetches live metadata from Gitea's REST API; null when unreachable/unknown.</summary>
    private async Task<ResourceDescriptor?> TryEnrichAsync(Parsed parsed, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(Config.BaseUrl))
        {
            return null;
        }

        var apiPath = parsed.Kind switch
        {
            "pull-request" => $"api/v1/repos/{parsed.Owner}/{parsed.Repo}/pulls/{parsed.Item}",
            "issue" => $"api/v1/repos/{parsed.Owner}/{parsed.Repo}/issues/{parsed.Item}",
            "commit" => $"api/v1/repos/{parsed.Owner}/{parsed.Repo}/git/commits/{parsed.Item}",
            "branch" => $"api/v1/repos/{parsed.Owner}/{parsed.Repo}/branches/{Uri.EscapeDataString(parsed.Item)}",
            _ => $"api/v1/repos/{parsed.Owner}/{parsed.Repo}",
        };

        try
        {
            var client = _httpFactory.CreateClient("resource-provider");
            using var request = new HttpRequestMessage(
                HttpMethod.Get, new Uri(new Uri(Config.BaseUrl.TrimEnd('/') + "/"), apiPath));
            if (!string.IsNullOrWhiteSpace(Config.Token))
            {
                request.Headers.TryAddWithoutValidation("Authorization", $"token {Config.Token}");
            }

            using var response = await client.SendAsync(request, ct);
            if (!response.IsSuccessStatusCode)
            {
                return null;
            }
            var json = await response.Content.ReadFromJsonAsync<JsonObject>(cancellationToken: ct);
            if (json is null)
            {
                return null;
            }

            var (title, status) = parsed.Kind switch
            {
                "pull-request" => (
                    $"#{parsed.Item} {json["title"]?.GetValue<string>()}",
                    json["merged"]?.GetValue<bool>() == true ? "merged" : json["state"]?.GetValue<string>()),
                "issue" => ($"#{parsed.Item} {json["title"]?.GetValue<string>()}", json["state"]?.GetValue<string>()),
                "commit" => (FirstLine(json["commit"]?["message"]?.GetValue<string>()) ?? Shorten(parsed.Item), "committed"),
                "branch" => ($"{parsed.Owner}/{parsed.Repo}:{parsed.Item}", "branch"),
                _ => (json["full_name"]?.GetValue<string>() ?? $"{parsed.Owner}/{parsed.Repo}", null),
            };

            // Keep a small curated metadata payload for richer plugin UIs.
            var metadata = new JsonObject
            {
                ["repository"] = $"{parsed.Owner}/{parsed.Repo}",
                ["author"] = json["user"]?["login"]?.GetValue<string>()
                    ?? json["commit"]?["author"]?["name"]?.GetValue<string>(),
            };

            return Describe(parsed, title, status, metadata.ToJsonString(), synced: true);
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            _logger.LogInformation("Gitea enrichment unavailable for {Url}: {Message}", parsed.Url, ex.Message);
            return null;
        }
    }

    private ResourceDescriptor Describe(Parsed parsed, string? title, string? status, string? metadataJson, bool synced)
    {
        var itemPart = parsed.Item.Length > 0 ? $"/{parsed.Kind switch
        {
            "pull-request" => "pull",
            "issue" => "issue",
            "branch" => "branch",
            _ => "commit",
        }}/{(parsed.Kind == "commit" ? Shorten(parsed.Item) : parsed.Item)}" : "";

        return new ResourceDescriptor
        {
            Provider = ProviderKey,
            Kind = parsed.Kind,
            Uri = $"gitea://{parsed.Owner}/{parsed.Repo}{itemPart}",
            Title = title ?? parsed.Kind switch
            {
                "pull-request" => $"{parsed.Owner}/{parsed.Repo} PR #{parsed.Item}",
                "issue" => $"{parsed.Owner}/{parsed.Repo} issue #{parsed.Item}",
                "commit" => $"{parsed.Owner}/{parsed.Repo} commit {Shorten(parsed.Item)}",
                "branch" => $"{parsed.Owner}/{parsed.Repo}:{parsed.Item}",
                _ => $"{parsed.Owner}/{parsed.Repo}",
            },
            Url = parsed.Url,
            ExternalId = parsed.Item.Length > 0 ? $"{parsed.Owner}/{parsed.Repo}#{parsed.Item}" : $"{parsed.Owner}/{parsed.Repo}",
            Status = status,
            MetadataJson = metadataJson,
            Synced = synced,
        };
    }

    private static string? FirstLine(string? text) =>
        string.IsNullOrWhiteSpace(text) ? null : text.Split('\n')[0].Trim();

    private static string Shorten(string sha) => sha.Length > 10 ? sha[..10] : sha;
}

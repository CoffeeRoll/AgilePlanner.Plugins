using AgilePlanner.PluginSdk;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Net.Http;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using System.Threading;
using System.Threading.Tasks;

namespace AgilePlanner.Plugins.WikiJs;

/// <summary>
/// Resolves Wiki.js page URLs from the companion wiki — the substrate for requirements
/// documents linked to work items. Claims URLs on the configured Wiki.js host. Beyond
/// resolution it offers deeper integration: page search, live page content (rendered inside
/// the requirements editor), and page provisioning ("Edit on Wiki.js"). Authenticated calls
/// use a configured API token or, more conveniently, self-service login with the wiki's
/// local admin credentials (wired by the AppHost). Never depends on the wiki being reachable.
/// </summary>
public class WikiJsResourceProvider(
    IOptions<WikiJsOptions> _options,
    IPluginSettings<WikiJsPlugin> _settings,
    IHttpClientFactory _httpFactory,
    ILogger<WikiJsResourceProvider> _logger) : IResourceProvider
{
    public const string ProviderKey = "wikijs";

    // The admin-login JWT is cached across (scoped) provider instances; re-login is cheap but
    // not free, and every enrichment/search/content call needs it.
    private static string? _cachedJwt;
    private static DateTime _cachedJwtAt;
    private static readonly SemaphoreSlim _jwtLock = new(1, 1);

    public string Key => ProviderKey;
    public string DisplayName => "Wiki.js";
    public int Priority => 20;
    public IReadOnlyList<string> Kinds => ["page"];
    public string InputHint => "A Wiki.js page URL";

    /// <summary>
    /// Configuration as stored settings resolve it, once <see cref="PrepareAsync"/> has run. Null
    /// until then, with the bound options as the fallback — so a path that reaches a synchronous
    /// member without preparing behaves as this provider did before settings existed.
    /// </summary>
    private WikiJsOptions? _resolved;

    private ProviderEndpointOptions Config => _resolved ?? _options.Value;

    /// <summary>Reads this plugin's settings for the request. The schema declares a
    /// ConfigurationKey per field, so an install that never opens the settings page is
    /// unaffected.</summary>
    public async Task PrepareAsync(CancellationToken ct)
    {
        if (_resolved is not null)
        {
            return; // once per request; this is a scoped service
        }

        var values = await _settings.GetAllAsync(ct: ct);
        _resolved = new WikiJsOptions
        {
            BaseUrl = values.GetValueOrDefault("baseUrl"),
            PublicUrl = values.GetValueOrDefault("publicUrl"),
            Token = values.GetValueOrDefault("token"),
            Username = values.GetValueOrDefault("username"),
            Password = values.GetValueOrDefault("password"),
        };
    }

    public string? PublicBaseUrl => (Config.PublicUrl ?? Config.BaseUrl)?.TrimEnd('/');

    public bool CanResolve(string input) => TryParse(input, out _, out _);

    public async Task<ResourceDescriptor?> ResolveAsync(string input, long projectId, CancellationToken ct)
    {
        await PrepareAsync(ct);
        if (!TryParse(input, out var path, out var url))
        {
            return null;
        }
        var enriched = await TryEnrichAsync(path, url, ct);
        return enriched ?? Describe(path, url, TitleFromPath(path), synced: false);
    }

    public async Task<ResourceDescriptor?> RefreshAsync(ResourceRefSnapshot current, CancellationToken ct)
    {
        await PrepareAsync(ct);
        return current.Url is not null && TryParse(current.Url, out var path, out var url)
            ? await TryEnrichAsync(path, url, ct)
            : null;
    }

    /// <summary>Searches wiki pages via GraphQL (needs a token or admin credentials).</summary>
    public async Task<IReadOnlyList<ResourceSearchHit>> SearchAsync(string query, long projectId, CancellationToken ct)
    {
        if (PublicBaseUrl is not string publicBase)
        {
            return [];
        }
        var jwt = await GetAuthTokenAsync(ct);
        if (jwt is null)
        {
            return [];
        }

        var response = await GraphqlAsync(new
        {
            query = "query($q:String!){pages{search(query:$q){results{title path locale}}}}",
            variables = new { q = query.Trim() },
        }, jwt, ct);
        var results = response?["data"]?["pages"]?["search"]?["results"] as JsonArray ?? [];

        var hits = new List<ResourceSearchHit>();
        foreach (var page in results.Take(5))
        {
            var path = page?["path"]?.GetValue<string>();
            var title = page?["title"]?.GetValue<string>();
            var locale = page?["locale"]?.GetValue<string>() ?? "en";
            if (path is null || title is null)
            {
                continue;
            }
            var url = $"{publicBase}/{locale}/{path}";
            hits.Add(new ResourceSearchHit
            {
                Input = url,
                Descriptor = Describe($"{locale}/{path}", url, title, synced: true),
            });
        }
        return hits;
    }

    /// <summary>The page's live markdown body, for rendering inside the app (e.g. a
    /// requirement doc showing its wiki page inline).</summary>
    public async Task<ResourceContent?> GetContentAsync(ResourceRefSnapshot current, CancellationToken ct)
    {
        await PrepareAsync(ct);
        if (string.IsNullOrWhiteSpace(current.ExternalId))
        {
            return null;
        }
        var jwt = await GetAuthTokenAsync(ct);
        if (jwt is null)
        {
            return null;
        }

        var (locale, path) = SplitLocale(current.ExternalId);
        var response = await GraphqlAsync(new
        {
            query = "query($p:String!,$l:String!){pages{singleByPath(path:$p,locale:$l){content title updatedAt}}}",
            variables = new { p = path, l = locale },
        }, jwt, ct);
        var page = response?["data"]?["pages"]?["singleByPath"];
        var content = page?["content"]?.GetValue<string>();
        if (content is null)
        {
            return null;
        }

        DateTime? updatedAt = DateTime.TryParse(page?["updatedAt"]?.GetValue<string>(), out var parsed)
            ? parsed
            : null;
        return new ResourceContent
        {
            Format = "markdown",
            Body = content,
            Title = page?["title"]?.GetValue<string>(),
            UpdatedAt = updatedAt,
        };
    }

    /// <summary>
    /// Ensures a wiki page exists at <paramref name="path"/> (locale "en"), seeding it with
    /// the given markdown when newly created — existing pages are never overwritten. Returns
    /// the page's view/edit URLs, or null when the wiki integration is not configured or the
    /// wiki is unreachable.
    /// </summary>
    public async Task<WikiPageLink?> EnsurePageAsync(string path, string title, string markdown, CancellationToken ct)
    {
        await PrepareAsync(ct);
        if (PublicBaseUrl is not string publicBase)
        {
            return null;
        }
        var jwt = await GetAuthTokenAsync(ct);
        if (jwt is null)
        {
            return null;
        }

        var link = new WikiPageLink($"{publicBase}/en/{path}", $"{publicBase}/e/en/{path}");
        if (await PageExistsAsync(path, jwt, ct))
        {
            return link;
        }

        var body = string.IsNullOrWhiteSpace(markdown)
            ? $"# {title}\n\n*Drafted from AgilePlanner — add details here.*"
            : markdown;
        var response = await GraphqlAsync(new
        {
            query = "mutation($c:String!,$p:String!,$t:String!){pages{create(content:$c,description:\"\",editor:\"markdown\",isPublished:true,isPrivate:false,locale:\"en\",path:$p,tags:[],title:$t){responseResult{succeeded errorCode message}}}}",
            variables = new { c = body, p = path, t = title },
        }, jwt, ct);
        var result = response?["data"]?["pages"]?["create"]?["responseResult"];
        if (result?["succeeded"]?.GetValue<bool>() == true)
        {
            _logger.LogInformation("Created wiki page {Path}", path);
            return link;
        }

        // A duplicate-create race still means the page exists — re-check before failing.
        if (await PageExistsAsync(path, jwt, ct))
        {
            return link;
        }
        _logger.LogInformation("Could not create wiki page {Path}: {Message}",
            path, result?["message"]?.GetValue<string>() ?? "no response");
        return null;
    }

    // ---- internals ----

    private async Task<bool> PageExistsAsync(string path, string jwt, CancellationToken ct)
    {
        var response = await GraphqlAsync(new
        {
            query = "query($p:String!){pages{singleByPath(path:$p,locale:\"en\"){id}}}",
            variables = new { p = path },
        }, jwt, ct);
        return response?["data"]?["pages"]?["singleByPath"]?["id"] is not null;
    }

    /// <summary>A token for authenticated GraphQL calls: the configured API token when
    /// present, else a cached self-service login with the wiki's local admin credentials.</summary>
    private async Task<string?> GetAuthTokenAsync(CancellationToken ct)
    {
        if (!string.IsNullOrWhiteSpace(Config.Token))
        {
            return Config.Token;
        }
        if (string.IsNullOrWhiteSpace(Config.BaseUrl) ||
            string.IsNullOrWhiteSpace(Config.Username) || string.IsNullOrWhiteSpace(Config.Password))
        {
            return null;
        }

        await _jwtLock.WaitAsync(ct);
        try
        {
            if (_cachedJwt is not null && DateTime.UtcNow - _cachedJwtAt < TimeSpan.FromMinutes(20))
            {
                return _cachedJwt;
            }
            var response = await GraphqlAsync(new
            {
                query = "mutation($u:String!,$p:String!){authentication{login(username:$u,password:$p,strategy:\"local\"){jwt responseResult{succeeded message}}}}",
                variables = new { u = Config.Username, p = Config.Password },
            }, jwt: null, ct);
            var token = response?["data"]?["authentication"]?["login"]?["jwt"]?.GetValue<string>();
            if (string.IsNullOrWhiteSpace(token))
            {
                _logger.LogInformation("Wiki.js admin login failed; wiki integration degraded.");
                return null;
            }
            _cachedJwt = token;
            _cachedJwtAt = DateTime.UtcNow;
            return token;
        }
        finally
        {
            _jwtLock.Release();
        }
    }

    private async Task<JsonObject?> GraphqlAsync(object payload, string? jwt, CancellationToken ct)
    {
        try
        {
            var client = _httpFactory.CreateClient("resource-provider");
            using var request = new HttpRequestMessage(
                HttpMethod.Post, new Uri(new Uri(Config.BaseUrl!.TrimEnd('/') + "/"), "graphql"));
            if (jwt is not null)
            {
                request.Headers.TryAddWithoutValidation("Authorization", $"Bearer {jwt}");
            }
            request.Content = JsonContent.Create(payload);
            using var response = await client.SendAsync(request, ct);
            if (!response.IsSuccessStatusCode)
            {
                return null;
            }
            return await response.Content.ReadFromJsonAsync<JsonObject>(cancellationToken: ct);
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            _logger.LogInformation("Wiki.js unavailable: {Message}", ex.Message);
            return null;
        }
    }

    /// <summary>Looks the page up via GraphQL to cache its real title.</summary>
    private async Task<ResourceDescriptor?> TryEnrichAsync(string path, string url, CancellationToken ct)
    {
        var jwt = await GetAuthTokenAsync(ct);
        if (jwt is null)
        {
            return null;
        }

        var (locale, lookupPath) = SplitLocale(path);
        var response = await GraphqlAsync(new
        {
            query = "query($p:String!,$l:String!){pages{singleByPath(path:$p,locale:$l){title description}}}",
            variables = new { p = lookupPath, l = locale },
        }, jwt, ct);
        var page = response?["data"]?["pages"]?["singleByPath"];
        var title = page?["title"]?.GetValue<string>();
        if (string.IsNullOrWhiteSpace(title))
        {
            return null;
        }

        var metadata = new JsonObject { ["description"] = page?["description"]?.GetValue<string>() };
        return Describe(path, url, title, synced: true, metadata.ToJsonString());
    }

    private bool TryParse(string input, out string path, out string url)
    {
        path = "";
        url = input;
        if (!Uri.TryCreate(input, UriKind.Absolute, out var uri) ||
            (uri.Scheme != "http" && uri.Scheme != "https") ||
            !MatchesConfiguredHost(uri))
        {
            return false;
        }

        // Wiki.js page paths may start with a locale segment ("/en/guides/setup"); the
        // canonical URI keeps the path exactly as pasted, minus leading/trailing slashes.
        path = uri.AbsolutePath.Trim('/');
        if (path.Length == 0 || path.StartsWith("graphql", StringComparison.OrdinalIgnoreCase) ||
            path.StartsWith("login", StringComparison.OrdinalIgnoreCase) ||
            path.StartsWith("a/", StringComparison.OrdinalIgnoreCase))
        {
            return false; // app/admin routes are not content pages
        }
        // The edit route ("/e/en/path") canonicalizes to the page itself.
        if (path.StartsWith("e/", StringComparison.OrdinalIgnoreCase) && path.Length > 2)
        {
            path = path[2..];
        }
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

    /// <summary>"en/guides/x" → ("en", "guides/x"); "guides/x" → ("en", "guides/x").</summary>
    private static (string Locale, string Path) SplitLocale(string path)
    {
        var first = path.Split('/')[0];
        return first.Length == 2 && path.Contains('/')
            ? (first, path[(first.Length + 1)..])
            : ("en", path);
    }

    private static ResourceDescriptor Describe(
        string path, string url, string title, bool synced, string? metadataJson = null) => new()
    {
        Provider = ProviderKey,
        Kind = "page",
        Uri = $"wikijs://{path}",
        Title = title,
        Url = url,
        ExternalId = path,
        Status = null,
        MetadataJson = metadataJson,
        Synced = synced,
    };

    /// <summary>"guides/board-setup" → "Board setup".</summary>
    private static string TitleFromPath(string path)
    {
        var last = path.Split('/').Last().Replace('-', ' ').Replace('_', ' ');
        return last.Length == 0
            ? path
            : CultureInfo.InvariantCulture.TextInfo.ToUpper(last[0]) + last[1..];
    }
}

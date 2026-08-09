using AgilePlanner.PluginSdk;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json.Nodes;
using System.Threading;
using System.Threading.Tasks;

namespace AgilePlanner.Plugins.Jenkins;

/// <summary>
/// Resolves Jenkins URLs — jobs (including folder-nested "/job/a/job/b" paths) and builds —
/// so work items and pipeline definitions can reference the CI that delivers them. Claims
/// only URLs on the configured Jenkins host; enrichment (display name, build result) uses the
/// Jenkins JSON API with optional user+token basic auth. Inert until
/// ResourceProviders__Jenkins__BaseUrl is configured, and — like every provider — degrades to
/// URL-parsed refs when Jenkins is unreachable.
/// </summary>
public class JenkinsResourceProvider(
    IOptions<JenkinsOptions> _options,
    IPluginSettings<JenkinsPlugin> _settings,
    IHttpClientFactory _httpFactory,
    ILogger<JenkinsResourceProvider> _logger) : IResourceProvider
{
    public const string ProviderKey = "jenkins";

    public string Key => ProviderKey;
    public string DisplayName => "Jenkins";
    public int Priority => 20;
    public IReadOnlyList<string> Kinds => ["job", "build"];
    public string InputHint => "A Jenkins job or build URL";

    /// <summary>
    /// Configuration as stored settings resolve it, once <see cref="PrepareAsync"/> has run. Null
    /// until then, with the bound options as the fallback — so a path that reaches a synchronous
    /// member without preparing behaves as this provider did before settings existed.
    /// </summary>
    private JenkinsOptions? _resolved;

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
        _resolved = new JenkinsOptions
        {
            BaseUrl = values.GetValueOrDefault("baseUrl"),
            PublicUrl = values.GetValueOrDefault("publicUrl"),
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
        return enriched ?? Describe(parsed, title: null, status: null, synced: false);
    }

    public async Task<ResourceDescriptor?> RefreshAsync(ResourceRefSnapshot current, CancellationToken ct)
    {
        await PrepareAsync(ct);
        return current.Url is not null && TryParse(current.Url, out var parsed)
            ? await TryEnrichAsync(parsed, ct)
            : null;
    }

    /// <summary>Searches top-level Jenkins jobs by name.</summary>
    public async Task<IReadOnlyList<ResourceSearchHit>> SearchAsync(string query, long projectId, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(Config.BaseUrl))
        {
            return [];
        }
        var root = await GetJsonAsync("api/json?tree=jobs[name,url,color]", ct);
        var jobs = root?["jobs"] as JsonArray ?? [];

        var term = query.Trim();
        var hits = new List<ResourceSearchHit>();
        foreach (var job in jobs)
        {
            var name = job?["name"]?.GetValue<string>();
            var url = job?["url"]?.GetValue<string>();
            if (name is null || url is null ||
                !name.Contains(term, StringComparison.OrdinalIgnoreCase) ||
                !TryParse(url, out var parsed))
            {
                continue;
            }
            hits.Add(new ResourceSearchHit
            {
                Input = url,
                Descriptor = Describe(parsed, name, StatusFromColor(job?["color"]?.GetValue<string>()), synced: true),
            });
            if (hits.Count >= 5)
            {
                break;
            }
        }
        return hits;
    }

    // ---- internals ----

    /// <summary>"jobPath" is the slash-joined job name chain ("folder/app-build");
    /// "build" is a build number when the URL points at one.</summary>
    private sealed record Parsed(string JobPath, string? Build, string Url);

    private bool TryParse(string input, out Parsed parsed)
    {
        parsed = default!;
        if (!Uri.TryCreate(input, UriKind.Absolute, out var uri) ||
            (uri.Scheme != "http" && uri.Scheme != "https") ||
            !MatchesConfiguredHost(uri))
        {
            return false;
        }

        // Jenkins URLs interleave "job" segments: /job/{folder}/job/{name}/{build?}/...
        var segments = uri.AbsolutePath.Trim('/').Split('/', StringSplitOptions.RemoveEmptyEntries);
        var names = new List<string>();
        string? build = null;
        for (var i = 0; i < segments.Length; i++)
        {
            if (string.Equals(segments[i], "job", StringComparison.OrdinalIgnoreCase) && i + 1 < segments.Length)
            {
                names.Add(Uri.UnescapeDataString(segments[++i]));
            }
            else if (names.Count > 0 && long.TryParse(segments[i], out _))
            {
                build = segments[i];
                break;
            }
        }
        if (names.Count == 0)
        {
            return false;
        }
        parsed = new Parsed(string.Join("/", names), build, input);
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

    private async Task<ResourceDescriptor?> TryEnrichAsync(Parsed parsed, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(Config.BaseUrl))
        {
            return null;
        }

        var jobApiPath = string.Join("/", parsed.JobPath.Split('/').Select(n => $"job/{Uri.EscapeDataString(n)}"));
        var apiPath = parsed.Build is null
            ? $"{jobApiPath}/api/json?tree=displayName,fullDisplayName,color"
            : $"{jobApiPath}/{parsed.Build}/api/json?tree=fullDisplayName,result,building";
        var json = await GetJsonAsync(apiPath, ct);
        if (json is null)
        {
            return null;
        }

        string? title;
        string? status;
        if (parsed.Build is null)
        {
            title = json["fullDisplayName"]?.GetValue<string>() ?? json["displayName"]?.GetValue<string>();
            status = StatusFromColor(json["color"]?.GetValue<string>());
        }
        else
        {
            title = json["fullDisplayName"]?.GetValue<string>();
            status = json["building"]?.GetValue<bool>() == true
                ? "building"
                : json["result"]?.GetValue<string>()?.ToLowerInvariant();
        }
        return Describe(parsed, title, status, synced: true);
    }

    private async Task<JsonObject?> GetJsonAsync(string apiPath, CancellationToken ct)
    {
        try
        {
            var client = _httpFactory.CreateClient("resource-provider");
            using var request = new HttpRequestMessage(
                HttpMethod.Get, new Uri(new Uri(Config.BaseUrl!.TrimEnd('/') + "/"), apiPath));
            if (!string.IsNullOrWhiteSpace(Config.Username) && !string.IsNullOrWhiteSpace(Config.Token))
            {
                request.Headers.Authorization = new AuthenticationHeaderValue("Basic",
                    Convert.ToBase64String(Encoding.UTF8.GetBytes($"{Config.Username}:{Config.Token}")));
            }
            using var response = await client.SendAsync(request, ct);
            return response.IsSuccessStatusCode
                ? await response.Content.ReadFromJsonAsync<JsonObject>(cancellationToken: ct)
                : null;
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            _logger.LogInformation("Jenkins unavailable: {Message}", ex.Message);
            return null;
        }
    }

    /// <summary>Jenkins encodes job health as ball colors; map to readable statuses.</summary>
    private static string? StatusFromColor(string? color)
    {
        if (color is null)
        {
            return null;
        }
        var building = color.EndsWith("_anime", StringComparison.OrdinalIgnoreCase);
        var baseColor = building ? color[..^"_anime".Length] : color;
        var status = baseColor.ToLowerInvariant() switch
        {
            "blue" or "green" => "success",
            "red" => "failed",
            "yellow" => "unstable",
            "aborted" => "aborted",
            "disabled" => "disabled",
            "notbuilt" => "not built",
            _ => baseColor,
        };
        return building ? "building" : status;
    }

    private ResourceDescriptor Describe(Parsed parsed, string? title, string? status, bool synced)
    {
        // Store the CANONICAL url ({origin}/job/a/job/b[/{n}]/) rather than whatever was
        // pasted — refs often carry suffixes like "/lastBuild" that make Jenkins redirect,
        // which breaks authenticated API calls made against the stored url later.
        var jobWebPath = string.Join("/", parsed.JobPath.Split('/').Select(n => $"job/{Uri.EscapeDataString(n)}"));
        var origin = Uri.TryCreate(parsed.Url, UriKind.Absolute, out var uri)
            ? uri.GetLeftPart(UriPartial.Authority)
            : PublicBaseUrl ?? "";
        var canonicalUrl = $"{origin}/{jobWebPath}/" + (parsed.Build is null ? "" : $"{parsed.Build}/");

        return new()
        {
            Provider = ProviderKey,
            Kind = parsed.Build is null ? "job" : "build",
            Uri = parsed.Build is null ? $"jenkins://{parsed.JobPath}" : $"jenkins://{parsed.JobPath}/{parsed.Build}",
            Title = title ?? (parsed.Build is null ? parsed.JobPath : $"{parsed.JobPath} #{parsed.Build}"),
            Url = canonicalUrl,
            ExternalId = parsed.Build is null ? parsed.JobPath : $"{parsed.JobPath}#{parsed.Build}",
            Status = status,
            Synced = synced,
        };
    }
}

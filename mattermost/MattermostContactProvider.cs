using AgilePlanner.PluginSdk;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using System;
using System.Collections.Generic;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using System.Threading;
using System.Threading.Tasks;

namespace AgilePlanner.Plugins.Mattermost;

/// <summary>
/// Resolves project members to their Mattermost accounts by email, live via the REST API —
/// nothing is persisted, so a username change in Mattermost shows on the next Team-page load.
/// Authenticates with the local service account the companion container's bootstrap script
/// creates, caching the session token. Every failure degrades to "no contact" — the Team page
/// must render fine with Mattermost down.
/// </summary>
public sealed class MattermostContactProvider(
    IHttpClientFactory _httpFactory,
    IOptions<MattermostOptions> _options,
    ILogger<MattermostContactProvider> _logger) : IMemberContactProvider
{
    // The service-account session token is cached across (scoped) provider instances;
    // re-login is cheap but not free, and Mattermost rate-limits the login endpoint.
    private static string? _cachedToken;
    private static DateTime _cachedTokenAt;
    private static readonly SemaphoreSlim _loginLock = new(1, 1);

    private MattermostOptions Config => _options.Value;

    public string Key => "mattermost";

    public string DisplayName => "Mattermost";

    private string? PublicBase => (Config.PublicUrl ?? Config.BaseUrl)?.TrimEnd('/');

    public async Task<IReadOnlyList<MemberContact>> GetContactsAsync(
        IReadOnlyList<string> emails, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(Config.BaseUrl) ||
            string.IsNullOrWhiteSpace(Config.ServiceUsername) ||
            string.IsNullOrWhiteSpace(Config.ServicePassword))
        {
            return [];
        }

        var token = await GetTokenAsync(forceRefresh: false, ct);
        if (token is null)
        {
            return [];
        }

        var results = new List<MemberContact>();
        var retriedAuth = false;
        foreach (var email in emails)
        {
            if (string.IsNullOrWhiteSpace(email))
            {
                continue;
            }
            try
            {
                var user = await LookupByEmailAsync(email, token, ct);

                // A stale/invalidated session comes back 401 — re-login once for the batch.
                if (user is null && _cachedToken is null && !retriedAuth)
                {
                    retriedAuth = true;
                    token = await GetTokenAsync(forceRefresh: true, ct);
                    if (token is null)
                    {
                        break;
                    }
                    user = await LookupByEmailAsync(email, token, ct);
                }

                var username = user?["username"]?.GetValue<string>();
                if (!string.IsNullOrWhiteSpace(username))
                {
                    results.Add(new MemberContact
                    {
                        Email = email,
                        Handle = username,
                        // Followed by a BROWSER, so the public address rather than the one the
                        // API service itself calls.
                        Url = $"{PublicBase}/{Config.TeamName}/messages/@{username}",
                    });
                }
            }
            catch (Exception ex) when (!IsCallerCancellation(ex, ct))
            {
                _logger.LogDebug(ex, "Mattermost contact lookup failed for one member.");
            }
        }
        return results;
    }

    /// <summary>The user object for an email, null when absent. A 401 clears the cached token
    /// (signalling the caller to re-authenticate).</summary>
    private async Task<JsonObject?> LookupByEmailAsync(string email, string token, CancellationToken ct)
    {
        var http = _httpFactory.CreateClient("mattermost-contacts");
        using var request = new HttpRequestMessage(
            HttpMethod.Get,
            $"{Config.BaseUrl!.TrimEnd('/')}/api/v4/users/email/{Uri.EscapeDataString(email)}");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);

        using var response = await http.SendAsync(request, ct);
        if (response.StatusCode == HttpStatusCode.Unauthorized)
        {
            _cachedToken = null;
            return null;
        }
        if (!response.IsSuccessStatusCode)
        {
            return null; // 404 = no Mattermost account for this email — simply no contact
        }
        return await response.Content.ReadFromJsonAsync<JsonObject>(cancellationToken: ct);
    }

    /// <summary>
    /// True only when the REQUEST was cancelled, so the caller's cancellation still propagates
    /// while an HttpClient timeout is treated as the service being unavailable.
    /// <para>
    /// Both arrive as <see cref="OperationCanceledException"/>, which is why a plain
    /// <c>ex is not OperationCanceledException</c> filter is not enough: a Mattermost that
    /// accepts connections but never answers — or an address that blackholes, which is what a
    /// misconfigured deployment looks like — hits the 4-second client timeout and would escape
    /// as a 500 on the Team page instead of the empty result these lookups are meant to
    /// degrade to.
    /// </para>
    /// </summary>
    private static bool IsCallerCancellation(Exception ex, CancellationToken ct) =>
        ex is OperationCanceledException && ct.IsCancellationRequested;

    /// <summary>The cached service-account session token, logging in when needed. Null when
    /// Mattermost is unreachable or the credentials are rejected.</summary>
    private async Task<string?> GetTokenAsync(bool forceRefresh, CancellationToken ct)
    {
        if (!forceRefresh && _cachedToken is not null &&
            DateTime.UtcNow - _cachedTokenAt < TimeSpan.FromMinutes(20))
        {
            return _cachedToken;
        }

        await _loginLock.WaitAsync(ct);
        try
        {
            if (!forceRefresh && _cachedToken is not null &&
                DateTime.UtcNow - _cachedTokenAt < TimeSpan.FromMinutes(20))
            {
                return _cachedToken; // another request won the race
            }

            var http = _httpFactory.CreateClient("mattermost-contacts");
            using var response = await http.PostAsJsonAsync(
                $"{Config.BaseUrl!.TrimEnd('/')}/api/v4/users/login",
                new { login_id = Config.ServiceUsername, password = Config.ServicePassword },
                ct);
            if (!response.IsSuccessStatusCode)
            {
                _logger.LogInformation(
                    "Mattermost service-account login failed ({Status}); contact lookup degraded.",
                    response.StatusCode);
                return null;
            }

            // Mattermost returns the session token in the "Token" response header.
            if (!response.Headers.TryGetValues("Token", out var values))
            {
                return null;
            }
            string? token = null;
            foreach (var value in values)
            {
                token = value;
                break;
            }
            if (string.IsNullOrWhiteSpace(token))
            {
                return null;
            }
            _cachedToken = token;
            _cachedTokenAt = DateTime.UtcNow;
            return token;
        }
        catch (Exception ex) when (!IsCallerCancellation(ex, ct))
        {
            _logger.LogDebug(ex, "Mattermost login failed; contact lookup degraded.");
            return null;
        }
        finally
        {
            _loginLock.Release();
        }
    }
}

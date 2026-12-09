using AgilePlanner.PluginSdk;
using Microsoft.Extensions.Logging;
using System;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Threading;
using System.Threading.Tasks;

namespace AgilePlanner.Plugins.Jenkins.Pipelines;

/// <summary>
/// Fetches Workflow API payloads from Jenkins. Parsing is <see cref="WorkflowApiReader"/>'s job.
/// </summary>
/// <remarks>
/// Split from the reader so the network lives in one small class and the interpretation is
/// testable without one.
///
/// Two rules this class exists to keep. It NEVER throws for an unreachable or unhappy Jenkins -
/// the pipeline page has to render when CI is down, so failure is a returned value. And it
/// forwards the caller's own SSO token, so a user who cannot see a job in Jenkins cannot see its
/// stages here; falling back to the plugin's credentials for reads would launder authorization.
/// </remarks>
public sealed class WorkflowApiClient(IHttpClientFactory _factory, ILogger<WorkflowApiClient> _logger)
{
    /// <summary>
    /// Its own client rather than the resource provider's. That one is tuned for
    /// interactive reference resolution at 4 seconds; this one sits behind a poll and wants
    /// longer, and quietly overriding a shared client's timeout surprises whoever owns it.
    /// </summary>
    public const string HttpClientName = "jenkins-workflow";

    /// <summary>
    /// What a fetch produced: the body, or why there isn't one, coded for the reader.
    /// </summary>
    public sealed record Fetch(string? Body, ApiError? Unavailable, bool NotSupported)
    {
        public static Fetch Ok(string body) => new(body, null, false);
        public static Fetch Failed(ApiError reason) => new(null, reason, false);

        /// <summary>
        /// Jenkins answered, but has no Workflow API - so no pipeline-stage-view.
        /// </summary>
        public static Fetch Unsupported() => new(null, null, true);
    }

    /// <summary>
    /// Recent runs for a job: <c>{jobUrl}/wfapi/runs</c>.
    /// </summary>
    public Task<Fetch> GetRunsAsync(string jobUrl, string? bearerToken, CancellationToken ct) =>
        GetAsync($"{jobUrl.TrimEnd('/')}/wfapi/runs", bearerToken, ct);

    /// <summary>
    /// One run with its stages: <c>{jobUrl}/{number}/wfapi/describe</c>.
    /// </summary>
    public Task<Fetch> GetRunAsync(string jobUrl, int number, string? bearerToken, CancellationToken ct) =>
        GetAsync($"{jobUrl.TrimEnd('/')}/{number}/wfapi/describe", bearerToken, ct);

    /// <summary>
    /// One stage with its steps. The id is run-scoped, so it is only meaningful with its run.
    /// </summary>
    public Task<Fetch> GetStageAsync(
        string jobUrl, int number, string stageId, string? bearerToken, CancellationToken ct) =>
        GetAsync($"{jobUrl.TrimEnd('/')}/{number}/execution/node/{stageId}/wfapi/describe",
            bearerToken, ct);

    /// <summary>
    /// One step's log. A stage has none of its own; see <see cref="WorkflowApiReader.ReadStepIds"/>.
    /// </summary>
    public Task<Fetch> GetStepLogAsync(
        string jobUrl, int number, string stepId, string? bearerToken, CancellationToken ct) =>
        GetAsync($"{jobUrl.TrimEnd('/')}/{number}/execution/node/{stepId}/wfapi/log",
            bearerToken, ct);

    private async Task<Fetch> GetAsync(string url, string? bearerToken, CancellationToken ct)
    {
        try
        {
            var client = _factory.CreateClient(HttpClientName);

            using var request = new HttpRequestMessage(HttpMethod.Get, url);
            if (!string.IsNullOrWhiteSpace(bearerToken))
            {
                request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", bearerToken);
            }

            using var response = await client.SendAsync(request, ct);

            // A 404 on wfapi means the endpoint is not there, which means pipeline-stage-view is
            // not installed. Detected rather than assumed, as the spec requires, so the UI can
            // fall back to build-level status instead of showing an error.
            if (response.StatusCode == HttpStatusCode.NotFound)
            {
                return Fetch.Unsupported();
            }

            if (response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
            {
                // The caller's own token was refused. Correct behaviour, not a fault: they cannot
                // see this job in Jenkins, so they do not see its stages here either.
                return Fetch.Failed(JenkinsRunMessages.RunsForbidden());
            }

            if (!response.IsSuccessStatusCode)
            {
                return Fetch.Failed(JenkinsRunMessages.RunsStatus((int)response.StatusCode));
            }

            return Fetch.Ok(await response.Content.ReadAsStringAsync(ct));
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw; // The caller went away; not a CI failure.
        }
        catch (Exception ex)
        {
            // Deliberately broad. Everything from DNS to TLS to a proxy closing the socket arrives
            // here, and none of it should reach a user as a stack trace on the pipeline page.
            _logger.LogDebug(ex, "Could not read the Workflow API at {Url}.", url);
            return Fetch.Failed(JenkinsRunMessages.RunsUnreachable());
        }
    }
}

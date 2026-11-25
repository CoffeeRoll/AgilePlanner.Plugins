using AgilePlanner.PluginSdk;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using System;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json.Nodes;
using System.Threading;
using System.Threading.Tasks;
using System.Xml.Linq;

namespace AgilePlanner.Plugins.Jenkins;

/// <summary>
/// Triggers builds of Jenkins jobs (the "run pipeline" button), as the user who clicked run
/// whenever possible. Before triggering, the pipeline's Jenkinsfile is synced onto the job's
/// inline script via config.xml - the job runs its OWN configured script, so without the
/// sync the stages edited in AgilePlanner would never execute. Identity: everything shares
/// the Keycloak SSO, so the first attempt forwards the caller's bearer token - the companion
/// stack fronts Jenkins with an oauth2-proxy gateway that validates realm tokens and passes
/// the identity through, so the build is recorded as that user. When the token is rejected,
/// it falls back to the configured service account (user + API token), then to an anonymous
/// POST. Each attempt fetches a CSRF crumb with its own identity and carries the session
/// cookie to the POSTs (Jenkins binds crumbs to the session); parameterized jobs fall back
/// to buildWithParameters with defaults.
/// </summary>
public class JenkinsPipelineRunner(
    IOptions<JenkinsOptions> _options,
    IHttpClientFactory _httpFactory,
    IPluginSettings<JenkinsPlugin> _settings,
    Pipelines.BuildNotices _buildNotices,
    ILogger<JenkinsPipelineRunner> _logger) : IPipelineRunner
{
    /// <summary>
    /// Cookie-less client (see JenkinsPlugin): Jenkins session cookies are carried
    /// per attempt explicitly, never shared across requests or users.
    /// </summary>
    public const string HttpClientName = "jenkins-runner";

    public string Key => JenkinsResourceProvider.ProviderKey;
    public string DisplayName => "Jenkins";

    private JenkinsOptions Config => _options.Value;

    public bool CanRun(string jobUrl) => TryCanonicalJobUrl(jobUrl, out _);

    /// <summary>
    /// Rebuilds the clean job URL ({origin}/job/a/job/b) from whatever was pasted -
    /// refs often carry suffixes like "/lastBuild" or a build number, and hitting those makes
    /// Jenkins redirect, which HttpClient would follow WITHOUT the Authorization header.
    /// </summary>
    private bool TryCanonicalJobUrl(string url, out string canonical)
    {
        canonical = "";
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) ||
            (uri.Scheme != "http" && uri.Scheme != "https") ||
            !MatchesConfiguredHost(uri))
        {
            return false;
        }
        // Path segments stay percent-encoded; collect the /job/{name} chain and drop the rest.
        var segments = uri.AbsolutePath.Trim('/').Split('/', StringSplitOptions.RemoveEmptyEntries);
        var names = new List<string>();
        for (var i = 0; i < segments.Length; i++)
        {
            if (string.Equals(segments[i], "job", StringComparison.OrdinalIgnoreCase) && i + 1 < segments.Length)
            {
                names.Add(segments[++i]);
            }
        }
        if (names.Count == 0)
        {
            return false;
        }
        canonical = uri.GetLeftPart(UriPartial.Authority) + "/" +
            string.Join("/", names.Select(n => $"job/{n}"));
        return true;
    }

    /// <summary>
    /// Which identity an attempt presents, for the sentence that says which one Jenkins took.
    /// </summary>
    private enum Identity { Sso, ServiceAccount, Anonymous }

    /// <summary>
    /// One way of authenticating the trigger; tried in order until one is accepted.
    /// </summary>
    private sealed record AuthAttempt(string Label, Identity Kind, Action<HttpRequestMessage> Apply)
    {
        /// <summary>The clicking user's own SSO token, so Jenkins records the run as them.</summary>
        public bool AsUser => Kind == Identity.Sso;
    }

    /// <summary>
    /// What happened on the job before the build was queued.
    /// </summary>
    private enum QueuedAfter { Nothing, JobCreated, StagesSynced, NotSynced }

    /// <summary>
    /// The sentence for a queued build: what came first, and which identity Jenkins accepted - the
    /// clicking user by name, or the fallback it used instead. Each is a sentence of its own in the
    /// catalog (<see cref="JenkinsRunMessages"/>).
    /// </summary>
    private static ApiError Queued(QueuedAfter after, AuthAttempt attempt, PipelineRunContext context)
    {
        var user = attempt.AsUser ? context.UserName : null;
        return after switch
        {
            QueuedAfter.JobCreated => user is not null
                ? JenkinsRunMessages.JobCreatedQueuedAs(user)
                : attempt.Kind switch
                {
                    Identity.Sso => JenkinsRunMessages.JobCreatedQueuedWithToken(),
                    Identity.ServiceAccount => JenkinsRunMessages.JobCreatedQueuedWithServiceAccount(),
                    _ => JenkinsRunMessages.JobCreatedQueuedAnonymously(),
                },
            QueuedAfter.StagesSynced => user is not null
                ? JenkinsRunMessages.SyncedQueuedAs(user)
                : attempt.Kind switch
                {
                    Identity.Sso => JenkinsRunMessages.SyncedQueuedWithToken(),
                    Identity.ServiceAccount => JenkinsRunMessages.SyncedQueuedWithServiceAccount(),
                    _ => JenkinsRunMessages.SyncedQueuedAnonymously(),
                },
            QueuedAfter.NotSynced => user is not null
                ? JenkinsRunMessages.QueuedNotSyncedAs(user)
                : attempt.Kind switch
                {
                    Identity.Sso => JenkinsRunMessages.QueuedNotSyncedWithToken(),
                    Identity.ServiceAccount => JenkinsRunMessages.QueuedNotSyncedWithServiceAccount(),
                    _ => JenkinsRunMessages.QueuedNotSyncedAnonymously(),
                },
            _ => user is not null
                ? JenkinsRunMessages.QueuedAs(user)
                : attempt.Kind switch
                {
                    Identity.Sso => JenkinsRunMessages.QueuedWithToken(),
                    Identity.ServiceAccount => JenkinsRunMessages.QueuedWithServiceAccount(),
                    _ => JenkinsRunMessages.QueuedAnonymously(),
                },
        };
    }

    /// <summary>
    /// A CSRF crumb plus the session cookies it is bound to.
    /// </summary>
    private sealed record Crumb(string Field, string Value, IReadOnlyList<string> Cookies);

    private enum SyncOutcome
    {
        Synced,          // job script replaced with the pipeline definition
        AlreadyCurrent,  // job script already matches
        NotSyncable,     // job's definition isn't an inline pipeline script (e.g. from SCM)
        AuthRejected,    // this identity may not read/write the job config - try the next one
        Failed,          // Jenkins refused the update for a non-auth reason
    }

    private sealed record SyncResult(SyncOutcome Outcome, HttpStatusCode? Status = null);

    /// <summary>
    /// Statuses that mean "this identity was not accepted" - including redirects,
    /// which the SSO gateway issues (towards the login page) instead of a bare 401.
    /// </summary>
    private static bool IsAuthProblem(HttpStatusCode? status) =>
        status is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden or HttpStatusCode.NotFound ||
        (status is { } code && (int)code is >= 300 and < 400);

    public async Task<PipelineRunResult> TriggerAsync(string jobUrl, PipelineRunContext context, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(Config.BaseUrl))
        {
            return new PipelineRunResult { Started = false, Message = JenkinsRunMessages.NotConfigured() };
        }
        if (!TryCanonicalJobUrl(jobUrl, out var baseUrl))
        {
            return new PipelineRunResult { Started = false, Message = JenkinsRunMessages.NotAJobUrl() };
        }
        try
        {
            var client = _httpFactory.CreateClient(HttpClientName);
            var callback = await CallbackBaseAsync(ct);
            // The crumb issuer lives at the Jenkins root of the same origin as the job.
            var origin = new Uri(baseUrl).GetLeftPart(UriPartial.Authority);

            HttpStatusCode? last = null;
            foreach (var attempt in BuildAttempts(context))
            {
                var crumb = await GetCrumbAsync(client, origin, attempt, ct);

                // Push the pipeline's stages onto the job first - the job runs ITS configured
                // script, so without this the AgilePlanner definition would never execute.
                var synced = false;
                var notSyncable = false;
                if (!string.IsNullOrWhiteSpace(context.Definition))
                {
                    var sync = await EnsureDefinitionAsync(client, baseUrl, attempt, crumb, context.Definition, context.ProjectId, callback, ct);
                    if (sync.Outcome == SyncOutcome.AuthRejected)
                    {
                        _logger.LogInformation("Jenkins config sync via {Label} answered {Status}", attempt.Label, sync.Status);
                        last = sync.Status;
                        continue;
                    }
                    if (sync.Outcome == SyncOutcome.Failed)
                    {
                        return new PipelineRunResult
                        {
                            Started = false,
                            Message = JenkinsRunMessages.DefinitionRejected((int?)sync.Status),
                        };
                    }
                    synced = sync.Outcome is SyncOutcome.Synced or SyncOutcome.AlreadyCurrent;
                    if (sync.Outcome == SyncOutcome.NotSyncable)
                    {
                        notSyncable = true;
                    }
                }

                var status = await PostAsync(client, $"{baseUrl}/build?delay=0sec", attempt, crumb, ct);
                if (status == HttpStatusCode.BadRequest)
                {
                    // Parameterized jobs reject plain /build; queue with default parameters.
                    status = await PostAsync(client, $"{baseUrl}/buildWithParameters?delay=0sec", attempt, crumb, ct);
                }
                if (status is HttpStatusCode.Created or HttpStatusCode.OK)
                {
                    var after = synced ? QueuedAfter.StagesSynced
                        : notSyncable ? QueuedAfter.NotSynced
                        : QueuedAfter.Nothing;
                    return new PipelineRunResult
                    {
                        Started = true,
                        Message = Queued(after, attempt, context),
                        Url = jobUrl,
                    };
                }
                _logger.LogInformation("Jenkins trigger via {Label} answered {Status}", attempt.Label, status);
                last = status;
                // 401/403/redirect-to-login = identity rejected; 404 can also mean "not
                // allowed to see the job". Anything else won't improve with different auth.
                if (!IsAuthProblem(status))
                {
                    break;
                }
            }

            return new PipelineRunResult
            {
                Started = false,
                Message = last switch
                {
                    HttpStatusCode.NotFound => JenkinsRunMessages.JobNotFound(),
                    _ when IsAuthProblem(last) => JenkinsRunMessages.EveryIdentityRejected(),
                    _ => JenkinsRunMessages.JenkinsStatus((int?)last),
                },
            };
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            _logger.LogInformation("Jenkins trigger unavailable: {Message}", ex.Message);
            return new PipelineRunResult { Started = false, Message = JenkinsRunMessages.Unreachable() };
        }
    }

    public async Task<PipelineRunResult> ProvisionAndRunAsync(PipelineRunContext context, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(Config.BaseUrl))
        {
            return new PipelineRunResult { Started = false, Message = JenkinsRunMessages.NotConfigured() };
        }

        // A pipeline's own job lives at {jenkins}/job/agp-p{project}/job/PL-{number}. The folder
        // is keyed on the immutable project id and the job on the immutable pipeline number, so
        // renames never orphan the job and every pipeline keeps its own build history in Jenkins.
        var root = Config.BaseUrl.TrimEnd('/');
        var folderName = $"agp-p{context.ProjectId}";
        var jobName = $"PL-{context.PipelineNumber}";
        var folderUrl = $"{root}/job/{folderName}";
        var jobUrl = $"{folderUrl}/job/{jobName}";
        var origin = new Uri(root).GetLeftPart(UriPartial.Authority);
        var definition = context.Definition ?? "";

        try
        {
            var client = _httpFactory.CreateClient(HttpClientName);
            var callback = await CallbackBaseAsync(ct);
            HttpStatusCode? last = null;

            foreach (var attempt in BuildAttempts(context))
            {
                var crumb = await GetCrumbAsync(client, origin, attempt, ct);

                // 1) Per-project folder.
                var folder = await EnsureItemAsync(client, root, folderName, folderUrl, FolderConfigXml, attempt, crumb, ct);
                if (folder.Outcome == ProvisionOutcome.AuthRejected) { last = folder.Status; continue; }
                if (folder.Outcome == ProvisionOutcome.Failed)
                {
                    return new PipelineRunResult { Started = false, Message = JenkinsRunMessages.FolderNotCreated((int?)folder.Status) };
                }

                // 2) The pipeline's own job (created carrying the current definition).
                var job = await EnsureItemAsync(client, folderUrl, jobName, jobUrl, BuildJobConfigXml(definition, callback is null ? null : _buildNotices.CallbackUrl(callback, context.ProjectId)), attempt, crumb, ct);
                if (job.Outcome == ProvisionOutcome.AuthRejected) { last = job.Status; continue; }
                if (job.Outcome == ProvisionOutcome.Failed)
                {
                    return new PipelineRunResult { Started = false, Message = JenkinsRunMessages.JobNotCreated((int?)job.Status) };
                }

                // 3) Keep an existing job's inline script current (a freshly created one already matches).
                if (job.Outcome == ProvisionOutcome.Exists && (!string.IsNullOrWhiteSpace(definition) || callback is not null))
                {
                    var sync = await EnsureDefinitionAsync(client, jobUrl, attempt, crumb, definition, context.ProjectId, callback, ct);
                    if (sync.Outcome == SyncOutcome.AuthRejected) { last = sync.Status; continue; }
                    if (sync.Outcome == SyncOutcome.Failed)
                    {
                        return new PipelineRunResult
                        {
                            Started = false,
                            Message = JenkinsRunMessages.DefinitionRejected((int?)sync.Status),
                        };
                    }
                }

                // 4) Trigger the pipeline's own job.
                var status = await PostAsync(client, $"{jobUrl}/build?delay=0sec", attempt, crumb, ct);
                if (status == HttpStatusCode.BadRequest)
                {
                    status = await PostAsync(client, $"{jobUrl}/buildWithParameters?delay=0sec", attempt, crumb, ct);
                }
                if (status is HttpStatusCode.Created or HttpStatusCode.OK)
                {
                    var after = job.Outcome == ProvisionOutcome.Created ? QueuedAfter.JobCreated : QueuedAfter.Nothing;
                    return new PipelineRunResult { Started = true, Message = Queued(after, attempt, context), Url = jobUrl };
                }
                _logger.LogInformation("Jenkins trigger of {Job} via {Label} answered {Status}", jobName, attempt.Label, status);
                last = status;
                if (!IsAuthProblem(status))
                {
                    break;
                }
            }

            return new PipelineRunResult
            {
                Started = false,
                Message = IsAuthProblem(last)
                    ? JenkinsRunMessages.EveryIdentityRejectedProvisioning()
                    : JenkinsRunMessages.JenkinsStatus((int?)last),
            };
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            _logger.LogInformation("Jenkins provisioning unavailable: {Message}", ex.Message);
            return new PipelineRunResult { Started = false, Message = JenkinsRunMessages.Unreachable() };
        }
    }

    private enum ProvisionOutcome { Exists, Created, AuthRejected, Failed }

    private sealed record ProvisionResult(ProvisionOutcome Outcome, HttpStatusCode? Status = null);

    /// <summary>
    /// Ensures a Jenkins item (folder or job) exists at <paramref name="itemUrl"/>,
    /// creating it under <paramref name="parentUrl"/> via createItem when missing. Idempotent -
    /// a concurrent run that created it first is treated as success.
    /// </summary>
    private async Task<ProvisionResult> EnsureItemAsync(
        HttpClient client, string parentUrl, string name, string itemUrl, string configXml,
        AuthAttempt attempt, Crumb? crumb, CancellationToken ct)
    {
        using var get = new HttpRequestMessage(HttpMethod.Get, $"{itemUrl}/api/json");
        attempt.Apply(get);
        using var getResponse = await client.SendAsync(get, ct);
        if (getResponse.IsSuccessStatusCode)
        {
            return new ProvisionResult(ProvisionOutcome.Exists);
        }
        // 404 = not created yet (create it below). 401/403/redirect = this identity can't see it.
        if (getResponse.StatusCode != HttpStatusCode.NotFound && IsAuthProblem(getResponse.StatusCode))
        {
            return new ProvisionResult(ProvisionOutcome.AuthRejected, getResponse.StatusCode);
        }

        using var post = new HttpRequestMessage(HttpMethod.Post, $"{parentUrl}/createItem?name={Uri.EscapeDataString(name)}");
        attempt.Apply(post);
        if (crumb is not null)
        {
            post.Headers.TryAddWithoutValidation(crumb.Field, crumb.Value);
            if (crumb.Cookies.Count > 0)
            {
                post.Headers.TryAddWithoutValidation("Cookie", string.Join("; ", crumb.Cookies));
            }
        }
        post.Content = new StringContent(configXml, Encoding.UTF8, "application/xml");
        using var postResponse = await client.SendAsync(post, ct);
        if (postResponse.IsSuccessStatusCode)
        {
            return new ProvisionResult(ProvisionOutcome.Created);
        }
        if (IsAuthProblem(postResponse.StatusCode))
        {
            return new ProvisionResult(ProvisionOutcome.AuthRejected, postResponse.StatusCode);
        }
        // Jenkins answers 400 when the item already exists - a race with a concurrent run.
        if (postResponse.StatusCode == HttpStatusCode.BadRequest)
        {
            using var recheck = new HttpRequestMessage(HttpMethod.Get, $"{itemUrl}/api/json");
            attempt.Apply(recheck);
            using var recheckResponse = await client.SendAsync(recheck, ct);
            if (recheckResponse.IsSuccessStatusCode)
            {
                return new ProvisionResult(ProvisionOutcome.Exists);
            }
        }
        return new ProvisionResult(ProvisionOutcome.Failed, postResponse.StatusCode);
    }

    /// <summary>
    /// config.xml for the per-project CloudBees folder that holds pipeline jobs.
    /// The AllView's <c>owner</c> reference must climb FOUR levels to the Folder element
    /// (owner -> AllView -> views -> folderViews -> Folder). A shorter path leaves the view's owner
    /// null and Jenkins throws (<c>View.getOwner()</c> NPE) when rendering the folder, so the
    /// folder page shows "An error occurred when retrieving jobs for this view." Empty
    /// <c>&lt;views/&gt;</c> does NOT get auto-populated on load, hence the explicit AllView.
    /// Verified against a live Jenkins.
    /// </summary>
    private const string FolderConfigXml =
        "<com.cloudbees.hudson.plugins.folder.Folder>" +
        "<description>AgilePlanner-managed pipelines.</description>" +
        "<properties/>" +
        "<folderViews class=\"com.cloudbees.hudson.plugins.folder.views.DefaultFolderViewHolder\">" +
        "<views><hudson.model.AllView>" +
        "<owner class=\"com.cloudbees.hudson.plugins.folder.Folder\" reference=\"../../../..\"/>" +
        "<name>All</name><filterExecutors>false</filterExecutors><filterQueue>false</filterQueue>" +
        "<properties class=\"hudson.model.View$PropertyList\"/>" +
        "</hudson.model.AllView></views>" +
        "<primaryView>All</primaryView>" +
        "<tabBar class=\"hudson.views.DefaultViewsTabBar\"/>" +
        "</folderViews><healthMetrics/></com.cloudbees.hudson.plugins.folder.Folder>";

    /// <summary>
    /// config.xml for a pipeline job whose inline script is the AgilePlanner definition.
    /// Shaped so <see cref="EnsureDefinitionAsync"/> recognises it (flow-definition + CpsFlowDefinition).
    /// </summary>
    private static string BuildJobConfigXml(string definition, string? notifyUrl)
    {
        var flow = new XElement("flow-definition",
            new XAttribute("plugin", "workflow-job"),
            new XElement("description", ""),
            new XElement("keepDependencies", false),
            new XElement("properties", notifyUrl is null ? null : Pipelines.BuildNotices.Property(notifyUrl)),
            new XElement("definition",
                new XAttribute("class", "org.jenkinsci.plugins.workflow.cps.CpsFlowDefinition"),
                new XAttribute("plugin", "workflow-cps"),
                new XElement("script", definition.Replace("\r\n", "\n")),
                new XElement("sandbox", true)),
            new XElement("triggers"),
            new XElement("disabled", false));
        return flow.ToString(SaveOptions.DisableFormatting);
    }

    /// <summary>
    /// The identities to try, most specific first: the clicking user's SSO token,
    /// the configured service account, anonymous.
    /// </summary>
    private IReadOnlyList<AuthAttempt> BuildAttempts(PipelineRunContext context)
    {
        var attempts = new List<AuthAttempt>();

        if (!string.IsNullOrWhiteSpace(context.UserAccessToken))
        {
            var token = context.UserAccessToken;
            attempts.Add(new AuthAttempt("SSO user token", Identity.Sso, r =>
                r.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token)));
        }

        if (!string.IsNullOrWhiteSpace(Config.Username) && !string.IsNullOrWhiteSpace(Config.Token))
        {
            var basic = Convert.ToBase64String(Encoding.UTF8.GetBytes($"{Config.Username}:{Config.Token}"));
            attempts.Add(new AuthAttempt("service account", Identity.ServiceAccount, r =>
                r.Headers.Authorization = new AuthenticationHeaderValue("Basic", basic)));
        }

        attempts.Add(new AuthAttempt("anonymous", Identity.Anonymous, _ => { }));
        return attempts;
    }

    /// <summary>
    /// Makes the job's inline pipeline script match the AgilePlanner definition,
    /// via config.xml (read -> swap the CpsFlowDefinition &lt;script&gt; -> write back). Jobs
    /// whose definition comes from SCM (or non-pipeline jobs) are left alone.
    /// </summary>
    private async Task<SyncResult> EnsureDefinitionAsync(
        HttpClient client, string baseUrl, AuthAttempt attempt, Crumb? crumb, string definition,
        long projectId, string? callback, CancellationToken ct)
    {
        using var get = new HttpRequestMessage(HttpMethod.Get, $"{baseUrl}/config.xml");
        attempt.Apply(get);
        using var getResponse = await client.SendAsync(get, ct);
        if (IsAuthProblem(getResponse.StatusCode))
        {
            return new SyncResult(SyncOutcome.AuthRejected, getResponse.StatusCode);
        }
        if (!getResponse.IsSuccessStatusCode)
        {
            return new SyncResult(SyncOutcome.Failed, getResponse.StatusCode);
        }

        var xmlText = await getResponse.Content.ReadAsStringAsync(ct);
        // Jenkins saves configs with an XML 1.1 declaration, which .NET's parser refuses
        // outright. The content is 1.0-compatible, so drop the declaration before parsing
        // (the write-back below goes out without one, which Jenkins accepts).
        if (xmlText.StartsWith("<?xml", StringComparison.Ordinal))
        {
            var declarationEnd = xmlText.IndexOf("?>", StringComparison.Ordinal);
            if (declarationEnd > 0)
            {
                xmlText = xmlText[(declarationEnd + 2)..];
            }
        }
        XDocument doc;
        try
        {
            doc = XDocument.Parse(xmlText);
        }
        catch (Exception)
        {
            return new SyncResult(SyncOutcome.NotSyncable);
        }

        // Only inline pipeline scripts are ours to manage; CpsScmFlowDefinition (Jenkinsfile
        // from a repo) and non-pipeline job types stay untouched.
        var flowDefinition = doc.Root?.Element("definition");
        if (doc.Root?.Name.LocalName != "flow-definition" ||
            flowDefinition?.Attribute("class")?.Value != "org.jenkinsci.plugins.workflow.cps.CpsFlowDefinition")
        {
            return new SyncResult(SyncOutcome.NotSyncable);
        }

        var script = flowDefinition.Element("script");
        if (script is null)
        {
            script = new XElement("script");
            flowDefinition.AddFirst(script);
        }
        // Normalize line endings: Jenkins stores \n, and a spurious \r-only diff would
        // rewrite the config on every run. An empty definition leaves the script as it is.
        var desired = definition.Replace("\r\n", "\n");
        var changed = false;
        if (desired.Length > 0 && script.Value.Replace("\r\n", "\n") != desired)
        {
            script.Value = desired;
            changed = true;
        }
        // Jenkins reports this job's builds back, when an address for it is configured.
        if (callback is not null && _buildNotices.Apply(doc, callback, projectId))
        {
            changed = true;
        }
        if (!changed)
        {
            return new SyncResult(SyncOutcome.AlreadyCurrent);
        }

        using var post = new HttpRequestMessage(HttpMethod.Post, $"{baseUrl}/config.xml");
        attempt.Apply(post);
        if (crumb is not null)
        {
            post.Headers.TryAddWithoutValidation(crumb.Field, crumb.Value);
            if (crumb.Cookies.Count > 0)
            {
                post.Headers.TryAddWithoutValidation("Cookie", string.Join("; ", crumb.Cookies));
            }
        }
        post.Content = new StringContent(doc.ToString(SaveOptions.DisableFormatting), Encoding.UTF8, "application/xml");
        using var postResponse = await client.SendAsync(post, ct);
        return postResponse.IsSuccessStatusCode
            ? new SyncResult(SyncOutcome.Synced)
            : IsAuthProblem(postResponse.StatusCode)
                ? new SyncResult(SyncOutcome.AuthRejected, postResponse.StatusCode)
                : new SyncResult(SyncOutcome.Failed, postResponse.StatusCode);
    }

    /// <summary>
    /// Where Jenkins reaches this API to report builds, or null when nobody has set one and the
    /// pipelines pages keep polling instead.
    /// </summary>
    private async Task<string?> CallbackBaseAsync(CancellationToken ct)
    {
        var configured = await _settings.GetAsync("callbackUrl", ct: ct);
        return string.IsNullOrWhiteSpace(configured) ? null : configured.Trim();
    }

    private static async Task<HttpStatusCode?> PostAsync(
        HttpClient client, string url, AuthAttempt attempt, Crumb? crumb, CancellationToken ct)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, url);
        attempt.Apply(request);
        if (crumb is not null)
        {
            request.Headers.TryAddWithoutValidation(crumb.Field, crumb.Value);
            if (crumb.Cookies.Count > 0)
            {
                request.Headers.TryAddWithoutValidation("Cookie", string.Join("; ", crumb.Cookies));
            }
        }
        using var response = await client.SendAsync(request, ct);
        return response.StatusCode;
    }

    /// <summary>
    /// Fetches a CSRF crumb AS the attempt's identity, keeping the session cookies
    /// Jenkins binds the crumb to. Null when the issuer is off or this identity can't reach
    /// it - the POST then goes out without a crumb and the status speaks for itself.
    /// </summary>
    private async Task<Crumb?> GetCrumbAsync(HttpClient client, string origin, AuthAttempt attempt, CancellationToken ct)
    {
        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, $"{origin}/crumbIssuer/api/json");
            attempt.Apply(request);
            using var response = await client.SendAsync(request, ct);
            if (!response.IsSuccessStatusCode)
            {
                return null;
            }
            var json = JsonNode.Parse(await response.Content.ReadAsStringAsync(ct));
            var field = json?["crumbRequestField"]?.GetValue<string>();
            var value = json?["crumb"]?.GetValue<string>();
            if (field is null || value is null)
            {
                return null;
            }
            var cookies = response.Headers.TryGetValues("Set-Cookie", out var setCookies)
                ? setCookies.Select(c => c.Split(';')[0]).ToList()
                : [];
            return new Crumb(field, value, cookies);
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            _logger.LogInformation("Jenkins crumb fetch failed: {Message}", ex.Message);
            return null;
        }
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
}

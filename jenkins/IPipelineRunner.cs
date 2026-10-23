using AgilePlanner.PluginSdk;
using System.Threading;
using System.Threading.Tasks;

namespace AgilePlanner.Plugins.Jenkins;

/// <summary>
/// Who is triggering a run. All services share the same SSO (Keycloak), so the
/// runner can forward the caller's bearer token and Jenkins - configured against the same
/// realm - records the run as that user rather than a service account.
/// </summary>
public sealed class PipelineRunContext
{
    /// <summary>
    /// The triggering user's name (for attribution in messages/causes).
    /// </summary>
    public string? UserName { get; init; }

    /// <summary>
    /// The caller's SSO access token, verbatim from the API request. Null when
    /// unavailable; the runner degrades to its own credentials.
    /// </summary>
    public string? UserAccessToken { get; init; }

    /// <summary>
    /// The pipeline definition to run (the Jenkinsfile text). Synced onto the job
    /// before triggering, so the stages the user edited are what actually executes.
    /// </summary>
    public string? Definition { get; init; }

    /// <summary>
    /// The owning project's id - used to derive a stable per-project CI folder/path.
    /// </summary>
    public long ProjectId { get; init; }

    /// <summary>
    /// The pipeline's per-project number (its "PL-{n}" ref) - used to derive a stable
    /// per-pipeline job name that survives renames.
    /// </summary>
    public int PipelineNumber { get; init; }
}

/// <summary>
/// Outcome of asking Jenkins to start a run.
/// </summary>
public sealed class PipelineRunResult
{
    public bool Started { get; init; }

    /// <summary>
    /// The outcome a user reads ("Build queued as joe.", "Jenkins rejected every identity..."),
    /// coded so the web client can write it in the reader's language (<see cref="JenkinsRunMessages"/>).
    /// </summary>
    public ApiError? Message { get; init; }

    /// <summary>
    /// Browser URL to watch the run/queue item, when known.
    /// </summary>
    public string? Url { get; init; }
}

/// <summary>
/// Triggering CI runs - INTERNAL to this plugin (the pipelines feature and its Jenkins runner
/// live in the same assembly, so no SDK contract is needed; kept as an interface for testability).
/// Cross-plugin CI capability sharing is deferred until a proper design session.
/// </summary>
public interface IPipelineRunner
{
    /// <summary>
    /// Stable key, conventionally matching the plugin's resource provider ("jenkins").
    /// </summary>
    string Key { get; }

    string DisplayName { get; }

    /// <summary>
    /// Whether this runner can trigger the job at the given browser URL.
    /// </summary>
    bool CanRun(string jobUrl);

    /// <summary>
    /// Starts a run of the job, preferring the triggering user's identity from
    /// <paramref name="context"/> when the service accepts it. Always returns a result
    /// (Started=false with a message on failure) - never throw.
    /// </summary>
    Task<PipelineRunResult> TriggerAsync(string jobUrl, PipelineRunContext context, CancellationToken ct);

    /// <summary>
    /// Ensures the pipeline has its OWN CI job (derived from the identity in
    /// <paramref name="context"/>), creating it if missing, syncing the definition onto it,
    /// then triggering it. Gives every pipeline an independent run history in the CI service.
    /// Returns the job's browser URL in <see cref="PipelineRunResult.Url"/> so the host can
    /// remember it and read that job's status per-pipeline. Always returns a result
    /// (Started=false with a message on failure) - never throw.
    /// </summary>
    Task<PipelineRunResult> ProvisionAndRunAsync(PipelineRunContext context, CancellationToken ct);
}

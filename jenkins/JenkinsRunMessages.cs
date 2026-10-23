using AgilePlanner.Dtos;
using AgilePlanner.PluginSdk;
using System.Collections.Generic;

namespace AgilePlanner.Plugins.Jenkins;

/// <summary>
/// What a run reports: why it did not start, or how it was queued and as whom. And why the run view
/// has nothing to show.
/// </summary>
/// <remarks>
/// <para>
/// These ride inside successful responses, so they travel as a <see cref="MessageDto"/> beside the
/// English member they code (<c>MessageCoded</c> beside <c>Message</c>), which keeps an older
/// frontend reading the English through an update. The web client reads each sentence from the
/// plugin's catalog, <c>errors.&lt;name&gt;</c>, as it does a refusal's.
/// </para>
/// <para>
/// One factory per sentence, rather than one built from parts: "Job created; build queued as joe."
/// is one sentence to a translator, and the parts would not reorder in another language. Which
/// identity Jenkins accepted is part of the sentence for the same reason.
/// </para>
/// </remarks>
public static class JenkinsRunMessages
{
    private const string Plugin = "AgilePlanner.Plugins.Jenkins:";

    private const string NotSyncedNote =
        " Note: the job's definition is managed outside AgilePlanner (e.g. from SCM), so the stages here were not synced.";

    /// <summary>The wire form of a coded message: its code, its values, and the English.</summary>
    public static MessageDto ToDto(ApiError message) => new()
    {
        Code = message.Code,
        Args = new Dictionary<string, object?>(message.Args),
        Detail = message.Detail,
    };

    // ------------------------------------------------------------ not started

    public static ApiError NotConfigured() => new(
        Plugin + "notConfigured",
        "Jenkins is not configured.");

    public static ApiError NotAJobUrl() => new(
        Plugin + "notAJobUrl",
        "That reference isn't a Jenkins job URL.");

    public static ApiError DefinitionRejected(int? status) => new(
        Plugin + "definitionRejected",
        $"Jenkins wouldn't accept the updated job definition (HTTP {status}) - the build was not started so stale stages don't run.",
        ("status", status));

    public static ApiError FolderNotCreated(int? status) => new(
        Plugin + "folderNotCreated",
        $"Jenkins wouldn't create the pipelines folder (HTTP {status}).",
        ("status", status));

    public static ApiError JobNotCreated(int? status) => new(
        Plugin + "jobNotCreated",
        $"Jenkins wouldn't create the pipeline's job (HTTP {status}).",
        ("status", status));

    public static ApiError JobNotFound() => new(
        Plugin + "jobNotFound",
        "Jenkins couldn't find that job (or this identity may not see it).");

    public static ApiError EveryIdentityRejected() => new(
        Plugin + "everyIdentityRejected",
        "Jenkins rejected every identity - set up Jenkins to accept the SSO bearer token, or configure "
            + "ResourceProviders__Jenkins__Username and __Token (an API token).");

    public static ApiError EveryIdentityRejectedProvisioning() => new(
        Plugin + "everyIdentityRejectedProvisioning",
        "Jenkins rejected every identity - the account needs permission to create and build jobs, or "
            + "configure ResourceProviders__Jenkins__Username and __Token (an API token).");

    /// <summary>Any other answer from Jenkins, its status passed on as Jenkins gave it.</summary>
    public static ApiError JenkinsStatus(int? status) => new(
        Plugin + "jenkinsStatus",
        $"Jenkins answered {status}.",
        ("status", status));

    public static ApiError Unreachable() => new(
        Plugin + "unreachable",
        "Jenkins is unreachable.");

    // ----------------------------------------------------------------- queued

    public static ApiError QueuedAs(string user) => new(
        Plugin + "queuedAs", $"Build queued as {user}.", ("user", user));

    public static ApiError QueuedWithToken() => new(
        Plugin + "queuedWithToken", "Build queued (SSO user token).");

    public static ApiError QueuedWithServiceAccount() => new(
        Plugin + "queuedWithServiceAccount", "Build queued (service account).");

    public static ApiError QueuedAnonymously() => new(
        Plugin + "queuedAnonymously", "Build queued (anonymous).");

    public static ApiError JobCreatedQueuedAs(string user) => new(
        Plugin + "jobCreatedQueuedAs", $"Job created; build queued as {user}.", ("user", user));

    public static ApiError JobCreatedQueuedWithToken() => new(
        Plugin + "jobCreatedQueuedWithToken", "Job created; build queued (SSO user token).");

    public static ApiError JobCreatedQueuedWithServiceAccount() => new(
        Plugin + "jobCreatedQueuedWithServiceAccount", "Job created; build queued (service account).");

    public static ApiError JobCreatedQueuedAnonymously() => new(
        Plugin + "jobCreatedQueuedAnonymously", "Job created; build queued (anonymous).");

    public static ApiError SyncedQueuedAs(string user) => new(
        Plugin + "syncedQueuedAs", $"Stages synced; build queued as {user}.", ("user", user));

    public static ApiError SyncedQueuedWithToken() => new(
        Plugin + "syncedQueuedWithToken", "Stages synced; build queued (SSO user token).");

    public static ApiError SyncedQueuedWithServiceAccount() => new(
        Plugin + "syncedQueuedWithServiceAccount", "Stages synced; build queued (service account).");

    public static ApiError SyncedQueuedAnonymously() => new(
        Plugin + "syncedQueuedAnonymously", "Stages synced; build queued (anonymous).");

    public static ApiError QueuedNotSyncedAs(string user) => new(
        Plugin + "queuedNotSyncedAs", $"Build queued as {user}." + NotSyncedNote, ("user", user));

    public static ApiError QueuedNotSyncedWithToken() => new(
        Plugin + "queuedNotSyncedWithToken", "Build queued (SSO user token)." + NotSyncedNote);

    public static ApiError QueuedNotSyncedWithServiceAccount() => new(
        Plugin + "queuedNotSyncedWithServiceAccount", "Build queued (service account)." + NotSyncedNote);

    public static ApiError QueuedNotSyncedAnonymously() => new(
        Plugin + "queuedNotSyncedAnonymously", "Build queued (anonymous)." + NotSyncedNote);

    // --------------------------------------------------------------- run view

    /// <summary>The caller's own token was refused: they cannot see this job in Jenkins.</summary>
    public static ApiError RunsForbidden() => new(
        Plugin + "runsForbidden",
        "You do not have access to this job in the CI service.");

    public static ApiError RunsStatus(int status) => new(
        Plugin + "runsStatus",
        $"The CI service answered {status}.",
        ("status", status));

    public static ApiError RunsUnreachable() => new(
        Plugin + "runsUnreachable",
        "The CI service could not be reached.");
}

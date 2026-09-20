using System;

namespace AgilePlanner.Plugins.Jenkins.Pipelines;

/// <summary>
/// Translates Jenkins' Workflow API status vocabulary into <see cref="RunStatus"/>.
/// </summary>
/// <remarks>
/// The one place Jenkins' names are allowed to appear. Everything downstream - controller, DTOs,
/// UI - speaks <see cref="RunStatus"/>, so adding a second CI provider means writing another map
/// rather than touching anything that renders.
///
/// TOTAL by construction: an unrecognised value becomes <see cref="RunStatus.Unknown"/> rather
/// than throwing. Jenkins is free to add a status in a version we have not seen, and a pipeline
/// page that dies because of one is worse than one that says "unknown" next to a stage.
/// </remarks>
public static class RunStatusMap
{
    /// <summary>
    /// Maps a <c>wfapi</c> status string. Null, blank, or unrecognised values map to
    /// <see cref="RunStatus.Unknown"/>.
    /// </summary>
    public static RunStatus FromWorkflowApi(string? status) =>
        (status ?? "").Trim().ToUpperInvariant() switch
        {
            "SUCCESS" => RunStatus.Succeeded,
            "FAILED" or "FAILURE" => RunStatus.Failed,
            "IN_PROGRESS" or "RUNNING" => RunStatus.Running,
            "NOT_EXECUTED" or "SKIPPED" => RunStatus.Skipped,
            "ABORTED" => RunStatus.Aborted,
            "UNSTABLE" => RunStatus.Unstable,
            "PAUSED_PENDING_INPUT" => RunStatus.AwaitingInput,
            "QUEUED" or "NOT_STARTED" or "PENDING" => RunStatus.Pending,
            _ => RunStatus.Unknown,
        };

    /// <summary>
    /// Whether a run in this state can still change, which is what decides whether the UI keeps
    /// polling. <see cref="RunStatus.AwaitingInput"/> counts as live: it is waiting on a person,
    /// and it will move when they answer.
    /// </summary>
    public static bool IsLive(this RunStatus status) =>
        status is RunStatus.Running or RunStatus.Pending or RunStatus.AwaitingInput;

    /// <summary>
    /// Whether this state means the run stopped early, so the stages after it will never run.
    /// Used to render the remainder as skipped rather than as pending forever.
    /// </summary>
    public static bool IsTerminalFailure(this RunStatus status) =>
        status is RunStatus.Failed or RunStatus.Aborted;
}

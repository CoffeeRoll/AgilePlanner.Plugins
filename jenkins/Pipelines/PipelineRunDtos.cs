using AgilePlanner.Dtos;
using System;
using System.Collections.Generic;

namespace AgilePlanner.Plugins.Jenkins.Pipelines;

/// <summary>
/// One stage of a run, as the pipeline page renders it.
/// </summary>
public sealed class PipelineRunStageDto
{
    /// <summary>
    /// Jenkins' id for this stage WITHIN this run. Run-scoped, not stable across runs,
    /// so it is only ever used to fetch this run's log for this stage.
    /// </summary>
    public required string Id { get; init; }

    public required string Name { get; init; }

    public required RunStatus Status { get; init; }

    /// <summary>
    /// How long the stage took, or has taken so far while running.
    /// </summary>
    public long DurationMs { get; init; }

    /// <summary>
    /// Whether a log can be fetched. False for a stage that never executed, so the UI
    /// can avoid offering a click that returns nothing.
    /// </summary>
    public bool HasLog { get; init; }
}

/// <summary>
/// One run of a pipeline's CI job.
/// </summary>
public sealed class PipelineRunDto
{
    /// <summary>
    /// Jenkins' build number, which is what a user sees and quotes.
    /// </summary>
    public required int Number { get; init; }

    public required RunStatus Status { get; init; }

    public DateTimeOffset? StartedAt { get; init; }

    public long DurationMs { get; init; }

    /// <summary>
    /// Still changing, so the UI should keep polling. Derived rather than sent by
    /// Jenkins, so the frontend does not have to know which statuses are live.
    /// </summary>
    public bool IsLive { get; init; }

    /// <summary>
    /// Browser URL for this build, for the "Open in Jenkins" escape hatch.
    /// </summary>
    public string? Url { get; init; }

    public IReadOnlyList<PipelineRunStageDto> Stages { get; init; } = [];
}

/// <summary>
/// What the pipeline page gets back, including the case where CI could not be read.
/// </summary>
/// <remarks>
/// Unreachable CI is a value here rather than an error status, because the spec requires the page
/// to render without it. An endpoint that 500s when Jenkins is down would take the editor with it,
/// which is exactly the coupling this feature is supposed to avoid.
/// </remarks>
public sealed class PipelineRunsDto
{
    public IReadOnlyList<PipelineRunDto> Runs { get; init; } = [];

    /// <summary>
    /// True when the pipeline has no linked CI job at all - a different, and normal,
    /// state from CI being broken.
    /// </summary>
    public bool NotLinked { get; init; }

    /// <summary>
    /// Set when CI is linked but could not be read. Names what failed, for a stated empty
    /// state rather than a spinner.
    /// </summary>
    public string? Unavailable { get; init; }

    /// <summary>
    /// <see cref="Unavailable"/> with its code, for the reader's language. Beside the English rather
    /// than instead of it, so a frontend from before the code keeps working.
    /// </summary>
    public MessageDto? UnavailableCoded { get; init; }

    /// <summary>
    /// True when the CI server answered but does not expose the Workflow API, so only
    /// build-level status is available. Detected, not assumed.
    /// </summary>
    public bool StageDetailUnavailable { get; init; }
}

using System.Text.Json.Serialization;

namespace AgilePlanner.Plugins.Jenkins.Pipelines;

/// <summary>
/// What a run or one of its stages is doing, in this application's vocabulary.
/// </summary>
/// <remarks>
/// Deliberately ours rather than Jenkins'. Jenkins' own status names leak a CI server's model into
/// the UI, and a second provider would arrive with a different set. Mapping once, here, keeps that
/// contained to <see cref="RunStatusMap"/>.
///
/// SERIALIZED AS ITS NAME, and the attribute is load-bearing rather than stylistic. The frontend
/// declares this as a string union and every rendering decision is an equality test against one of
/// those words - the glyph, the chip colour, the failed border, the running spinner. Without the
/// converter System.Text.Json sends the underlying number (nothing in the host registers one
/// globally; there is no AddJsonOptions call in the API at all), every comparison silently fails,
/// and each stage renders as an anonymous grey circle regardless of what it did. TypeScript cannot
/// catch that: it describes the payload, it does not validate it. Pinned by
/// RunStatusWireFormatTests.
/// </remarks>
[JsonConverter(typeof(JsonStringEnumConverter<RunStatus>))]
public enum RunStatus
{
    /// <summary>
    /// Declared but not started. A stage the run has not reached yet.
    /// </summary>
    Pending = 0,

    Running = 1,
    Succeeded = 2,
    Failed = 3,

    /// <summary>
    /// Completed, but something in it was unhappy: Jenkins' UNSTABLE, typically a test
    /// failure that did not stop the build.
    /// </summary>
    Unstable = 4,

    /// <summary>
    /// Stopped by a person or a timeout rather than by failing.
    /// </summary>
    Aborted = 5,

    /// <summary>
    /// Not run at all, because an earlier stage failed or a condition excluded it.
    /// Distinct from Pending: this one is never going to run.
    /// </summary>
    Skipped = 6,

    /// <summary>
    /// Waiting for a human to approve an input step. Actionable in Jenkins, not here.
    /// </summary>
    AwaitingInput = 7,

    /// <summary>
    /// Jenkins said something this version does not recognise. Displayed as unknown
    /// rather than guessed at.
    /// </summary>
    Unknown = 8,
}

namespace AgilePlanner.Plugins.Jenkins.Pipelines;

/// <summary>
/// The topics of this plugin's live notices (AgilePlanner Specs/SSE.md). The pipelines pages listen
/// for them and reload, rather than polling Jenkins as often.
/// </summary>
public static class PipelineLiveTopics
{
    /// <summary>
    /// A build started, moved on or finished. The id is the pipeline's when it is known; a notice
    /// from Jenkins itself names only the project.
    /// </summary>
    public const string Run = "run";
}

namespace AgilePlanner.Plugins.Jenkins.Pipelines.Data;

/// <summary>
/// A reusable pipeline stage kept in the project's stage library ("ST-{Number}"). Owned by this
/// plugin; <see cref="ProjectId"/> is a soft reference (see <see cref="Pipeline"/>).
/// </summary>
public class PipelineStageTemplate : AuditableEntity
{
    public long ProjectId { get; set; }

    /// <summary>
    /// Per-project sequence number; displayed as "ST-{Number}".
    /// </summary>
    public int Number { get; set; }

    public string Name { get; set; } = string.Empty;

    /// <summary>
    /// The steps as JSON (same shape the pipeline editor uses:
    /// [{"type":"sh","text":"make build"}, ...]); opaque to the server.
    /// </summary>
    public string StepsJson { get; set; } = "[]";
}

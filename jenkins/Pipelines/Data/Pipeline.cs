namespace AgilePlanner.Plugins.Jenkins.Pipelines.Data;

/// <summary>
/// A CI/CD pipeline definition (Jenkinsfile), owned by this plugin. Same shape as the core entity it
/// replaces, except <see cref="ProjectId"/> is a <b>soft reference</b> (a bare id, no navigation and
/// no cross-schema FK) - the plugin's schema stays independent of core's, and orphan rows are
/// harmless because projects are soft-deleted.
/// </summary>
public class Pipeline : AuditableEntity
{
    public long ProjectId { get; set; }

    /// <summary>
    /// Per-project sequence number; displayed as "PL-{Number}".
    /// </summary>
    public int Number { get; set; }

    public string Name { get; set; } = string.Empty;

    /// <summary>
    /// The pipeline definition - declarative Jenkinsfile (Groovy) text.
    /// </summary>
    public string Definition { get; set; } = string.Empty;

    /// <summary>
    /// Browser URL of the pipeline's OWN provisioned CI job; null until first run.
    /// </summary>
    public string? JobUrl { get; set; }
}

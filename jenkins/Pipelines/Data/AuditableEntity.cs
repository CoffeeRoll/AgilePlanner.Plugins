using System;

namespace AgilePlanner.Plugins.Jenkins.Pipelines.Data;

/// <summary>
/// Plugin-local copy of the host's audit columns, so the plugin's tables match the shape of the
/// core <c>public."Pipelines"</c> / <c>public."PipelineStageTemplates"</c> tables exactly - which is
/// what lets the cutover "adopt" migration move those tables into this plugin's schema unchanged.
/// The plugin owns its own base rather than referencing core (no compile-time dependency on core).
/// </summary>
public abstract class AuditableEntity
{
    public long Id { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
    public long CreatedByUserId { get; set; }
    public string CreatedByName { get; set; } = null!;
    public bool IsDeleted { get; set; }
}

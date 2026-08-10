using AgilePlanner.PluginSdk;
using Microsoft.EntityFrameworkCore;

namespace AgilePlanner.Plugins.Jenkins.Pipelines.Data;

/// <summary>
/// The Pipelines plugin's EF context. Every table lives in the plugin's auto-derived schema
/// (see <see cref="PluginSchema"/>), isolated from core's <c>public</c> schema. The entity
/// configuration mirrors core's exactly (the per-project unique <c>(ProjectId, Number)</c> indexes)
/// so the cutover "adopt" migration can move the existing tables in unchanged - the only difference
/// from core is the dropped <c>Project</c> FK (soft reference).
/// </summary>
public sealed class PipelinesDbContext(DbContextOptions<PipelinesDbContext> options) : DbContext(options)
{
    public DbSet<Pipeline> Pipelines => Set<Pipeline>();
    public DbSet<PipelineStageTemplate> PipelineStageTemplates => Set<PipelineStageTemplate>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        base.OnModelCreating(modelBuilder);
        modelBuilder.HasDefaultSchema(PluginSchema.For(typeof(PipelinesDbContext)));

        // Pipeline numbers are a per-project sequence ("PL-3").
        modelBuilder.Entity<Pipeline>()
            .HasIndex(p => new { p.ProjectId, p.Number })
            .IsUnique();

        // Stage-library numbers are a per-project sequence ("ST-2").
        modelBuilder.Entity<PipelineStageTemplate>()
            .HasIndex(t => new { t.ProjectId, t.Number })
            .IsUnique();
    }
}

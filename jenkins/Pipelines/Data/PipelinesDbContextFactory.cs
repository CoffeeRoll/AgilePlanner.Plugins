using AgilePlanner.PluginSdk;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;

namespace AgilePlanner.Plugins.Jenkins.Pipelines.Data;

/// <summary>
/// Lets the EF Core CLI build this context at design time without the Aspire host. The connection
/// string is a placeholder - only used to build the model, never to connect. The history table is
/// pinned to the same auto-derived schema the runtime uses, so migrations record themselves there.
/// </summary>
public sealed class PipelinesDbContextFactory : IDesignTimeDbContextFactory<PipelinesDbContext>
{
    public PipelinesDbContext CreateDbContext(string[] args)
    {
        var options = new DbContextOptionsBuilder<PipelinesDbContext>()
            .UseNpgsql(
                "Host=localhost;Database=design;Username=postgres;Password=postgres",
                npgsql => npgsql.MigrationsHistoryTable(
                    "__EFMigrationsHistory", PluginSchema.For(typeof(PipelinesDbContext))))
            .Options;

        return new PipelinesDbContext(options);
    }
}

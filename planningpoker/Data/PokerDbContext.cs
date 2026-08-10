using AgilePlanner.PluginSdk;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;

namespace AgilePlanner.Plugins.PlanningPoker.Data;

/// <summary>
/// The Planning poker plugin's EF context. Every table lives in the plugin's auto-derived schema
/// (see <see cref="PluginSchema"/>), isolated from core's <c>public</c> schema. The configuration
/// mirrors core's exactly (same indexes, same votes->session cascade) so the cutover "adopt"
/// migration can move the existing tables in unchanged - the only difference from core is the
/// dropped <c>Project</c> FK (soft reference).
/// </summary>
public sealed class PokerDbContext(DbContextOptions<PokerDbContext> options) : DbContext(options)
{
    public DbSet<PokerSession> PokerSessions => Set<PokerSession>();
    public DbSet<PokerVote> PokerVotes => Set<PokerVote>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        base.OnModelCreating(modelBuilder);
        modelBuilder.HasDefaultSchema(PluginSchema.For(typeof(PokerDbContext)));

        modelBuilder.Entity<PokerSession>(b =>
        {
            b.ToTable("PokerSessions");
            b.HasKey(s => s.Id);
            b.HasIndex(s => s.ProjectId);
        });

        modelBuilder.Entity<PokerVote>(b =>
        {
            b.ToTable("PokerVotes");
            b.HasKey(v => v.Id);
            b.HasIndex(v => v.PokerSessionId);
            // Intra-plugin relationship - both tables live in this schema, so this FK is kept
            // (unlike the soft references to core's projects/cards/users).
            b.HasOne(v => v.PokerSession)
                .WithMany()
                .HasForeignKey(v => v.PokerSessionId)
                .OnDelete(DeleteBehavior.Cascade);
        });
    }
}

/// <summary>
/// Lets the EF Core CLI build this context at design time without the Aspire host. The connection
/// string is a placeholder - only used to build the model, never to connect. The history table is
/// pinned to the same auto-derived schema the runtime uses.
/// </summary>
public sealed class PokerDbContextFactory : IDesignTimeDbContextFactory<PokerDbContext>
{
    public PokerDbContext CreateDbContext(string[] args)
    {
        var options = new DbContextOptionsBuilder<PokerDbContext>()
            .UseNpgsql(
                "Host=localhost;Database=design;Username=postgres;Password=postgres",
                npgsql => npgsql.MigrationsHistoryTable(
                    "__EFMigrationsHistory", PluginSchema.For(typeof(PokerDbContext))))
            .Options;

        return new PokerDbContext(options);
    }
}

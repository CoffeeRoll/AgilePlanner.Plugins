using AgilePlanner.PluginSdk;
using AgilePlanner.Plugins.Triage;
using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Xunit;

namespace AgilePlanner.Plugins.Tests;

/// <summary>
/// The triage plugin's two contributions to a work item.
/// </summary>
/// <remarks>
/// Worth testing rather than eyeballing because both halves fail silently. A hook that returns
/// data under a key the contributor never declared is stored and simply never rendered, and a
/// deadline stamped on every Update instead of Created lets a card outrun its own SLA by being
/// edited. Neither shows up as an error anywhere.
/// </remarks>
public class TriagePluginTests
{
    private const int Bug = 1;
    private const int Task = 0;

    private static CardSnapshot Card(int type = Bug, string state = "New") => new()
    {
        Id = 1,
        ProjectId = 1,
        Number = 42,
        Title = "Login fails on Safari",
        Type = type,
        State = state,
    };

    private static Task<System.Collections.Generic.IReadOnlyDictionary<string, object?>?> Fire(
        CardLifecycleEvent e, CardSnapshot card) =>
        new TriageDeadlineHook().OnCardEventAsync(e, card, CancellationToken.None);

    [Fact]
    public async Task StampsATriageDeadlineOnANewBug()
    {
        var written = await Fire(CardLifecycleEvent.Created, Card());

        Assert.NotNull(written);
        Assert.True(DateTime.TryParse((string?)written!["dueBy"], out var due));
        Assert.True(due.Date > DateTime.UtcNow.Date);
    }

    [Theory]
    [InlineData(CardLifecycleEvent.Updated)]
    [InlineData(CardLifecycleEvent.Deleted)]
    public async Task DoesNotRestampOnLaterEvents(CardLifecycleEvent later)
    {
        // Merge is per-key, so a second stamp would overwrite the original deadline and quietly
        // extend it every time somebody edited the card.
        Assert.Null(await Fire(later, Card()));
    }

    [Fact]
    public async Task IgnoresWorkItemsThatAreNotBugs()
        => Assert.Null(await Fire(CardLifecycleEvent.Created, Card(type: Task)));

    [Fact]
    public void TheDeadlineSkipsWeekends()
    {
        // Friday 2026-08-07 plus two business days is Tuesday, not Sunday.
        var friday = new DateTime(2026, 8, 7);
        Assert.Equal(DayOfWeek.Friday, friday.DayOfWeek);

        var due = TriageDeadlineHook.AddBusinessDays(friday, 2);

        Assert.Equal(new DateTime(2026, 8, 11), due);
        Assert.Equal(DayOfWeek.Tuesday, due.DayOfWeek);
    }

    [Fact]
    public async Task TheHookOnlyWritesFieldsTheContributorDeclared()
    {
        // The host drops undeclared keys, so a mismatch between these two types is invisible:
        // the value is stored and never rendered. This is the test that catches a rename.
        var declared = new TriageFields().Fields.Select(f => f.Key).ToHashSet(StringComparer.OrdinalIgnoreCase);
        var written = await Fire(CardLifecycleEvent.Created, Card());

        Assert.All(written!.Keys, key => Assert.Contains(key, declared));
    }

    [Fact]
    public void TheContributorAndTheHookShareAKeySoValuesLandTogether()
    {
        // Both namespaces must match, or the typed fields and the deadline end up in two
        // different sections of the card's plugin state.
        Assert.Equal(new TriageFields().Key, new TriageDeadlineHook().Key);
    }

    [Fact]
    public void ExtendingACardAsksTheAdministratorForNothing()
    {
        // The floor of the consent model: contributing fields needs no data access, so the
        // install screen should show an empty permission list. If this ever fails, the plugin
        // started reading something and the install prompt changed with it.
        Assert.Empty(new TriagePlugin().Capabilities.Required);
    }
}

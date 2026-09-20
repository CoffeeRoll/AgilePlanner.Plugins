using AgilePlanner.PluginSdk;
using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;

namespace AgilePlanner.Plugins.Triage;

/// <summary>
/// Stamps a triage deadline on newly created bugs.
/// </summary>
/// <remarks>
/// The other half of the demonstration: a hook returns a dictionary and the host merges it into
/// the card's plugin state under this key, so a plugin can own derived data about a work item
/// without core having a column for it.
///
/// Only Created is acted on, deliberately. Updated fires on every edit, and re-stamping the
/// deadline each time would let a card outrun its own SLA simply by being touched. Merge is
/// per-key, so writing dueBy leaves severity, outcome and notes untouched.
///
/// One SDK limitation worth knowing before designing a hook: CardSnapshot carries core fields
/// only, not plugin state, so a hook cannot read what its own contributor stored. The deadline is
/// therefore a flat window rather than one derived from the severity a triager picks.
/// </remarks>
public sealed class TriageDeadlineHook : ICardLifecycleHook
{
    /// <summary>
    /// Matches TriageFields.Key so the deadline lands beside the typed fields.
    /// </summary>
    public string Key => "triage";

    /// <summary>
    /// Work item type 1 is Bug (see CardSnapshot.Type).
    /// </summary>
    private const int BugType = 1;

    private const int TriageWindowInBusinessDays = 2;

    public Task<IReadOnlyDictionary<string, object?>?> OnCardEventAsync(
        CardLifecycleEvent lifecycleEvent, CardSnapshot card, CancellationToken ct)
    {
        if (lifecycleEvent != CardLifecycleEvent.Created || card.Type != BugType)
        {
            return Task.FromResult<IReadOnlyDictionary<string, object?>?>(null);
        }

        var due = AddBusinessDays(DateTime.UtcNow.Date, TriageWindowInBusinessDays);

        // "yyyy-MM-dd" because the field is declared as a date, and the editor's date input
        // expects that shape. A round-trippable string also keeps the stored JSON readable.
        IReadOnlyDictionary<string, object?> values = new Dictionary<string, object?>
        {
            ["dueBy"] = due.ToString("yyyy-MM-dd"),
        };
        return Task.FromResult<IReadOnlyDictionary<string, object?>?>(values);
    }

    /// <summary>
    /// Advances past weekends, so a Friday bug is not already overdue on Monday.
    /// </summary>
    internal static DateTime AddBusinessDays(DateTime from, int days)
    {
        var result = from;
        while (days > 0)
        {
            result = result.AddDays(1);
            if (result.DayOfWeek is not (DayOfWeek.Saturday or DayOfWeek.Sunday))
            {
                days--;
            }
        }
        return result;
    }
}

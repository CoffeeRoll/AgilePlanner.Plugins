using AgilePlanner.PluginSdk;
using System.Collections.Generic;

namespace AgilePlanner.Plugins.Triage;

/// <summary>
/// The triage fields that appear on every work item, rendered by the core card editor.
/// </summary>
/// <remarks>
/// There is no frontend code in this plugin, and that is the point of ICardFieldContributor: the
/// host renders whatever is declared here from the field types below, and round-trips the values
/// through the card's plugin state. A plugin only needs its own UI when it wants something the
/// generic renderer cannot express.
///
/// Values land under the "triage" key in Card.PluginState, so they cannot collide with another
/// plugin's data, and the host discards any key not declared here.
/// </remarks>
public sealed class TriageFields : ICardFieldContributor
{
    /// <summary>
    /// Namespaces this plugin's values inside the card's plugin state.
    /// </summary>
    public string Key => "triage";

    public string DisplayName => "Triage";

    public IReadOnlyList<CardFieldDefinition> Fields =>
    [
        new()
        {
            Key = "severity",
            Label = "Severity",
            Type = "select",
            Options = ["Critical", "High", "Medium", "Low"],
        },
        new()
        {
            Key = "outcome",
            Label = "Triage outcome",
            Type = "select",
            Options = ["Pending", "Accepted", "Duplicate", "Needs info", "Rejected"],
        },
        new()
        {
            Key = "notes",
            Label = "Triage notes",
            Placeholder = "Steps to reproduce, affected customers, why this priority",
        },
        // Written by TriageDeadlineHook rather than typed, but declared so the editor shows it.
        // Anything the hook writes that is NOT declared here is stored and simply never displayed.
        new()
        {
            Key = "dueBy",
            Label = "Triage due by",
            Type = "date",
        },
    ];
}

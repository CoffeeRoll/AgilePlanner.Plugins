using AgilePlanner.PluginSdk;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace AgilePlanner.Plugins.Triage;

/// <summary>
/// Bug triage: severity, outcome and notes on any work item, plus an automatic triage deadline
/// on new bugs.
/// </summary>
/// <remarks>
/// The reference example for extending a work item without touching the core schema. It is the
/// smallest plugin here on purpose: no frontend bundle, no database, no external service and no
/// controller, because the two SDK contracts it implements are enough on their own.
///
/// It also demonstrates the floor of the permission model. Extending a card needs no capability
/// at all: the host hands the hook a snapshot and stores what it returns, so this plugin never
/// reads or writes work items through the data API. Installing it asks the administrator for
/// nothing.
/// </remarks>
public sealed class TriagePlugin : IAgilePlannerPluginWithContext, IPluginCapabilityDeclaration
{
    public string Name => "Triage";

    /// <summary>
    /// Nothing. The card fields and the deadline both travel through the host's own plumbing,
    /// which is not part of the capability surface.
    /// </summary>
    public PluginCapabilityManifest Capabilities => new()
    {
        Required = [],
        RequiresSystemActor = false,
        Rationale = "Adds fields to work items and stamps a triage deadline; reads no data.",
    };

    public void ConfigureServices(PluginSetupContext context)
    {
        context.Services.AddSingleton<ICardFieldContributor, TriageFields>();
        context.Services.AddSingleton<ICardLifecycleHook, TriageDeadlineHook>();
    }

    /// <summary>
    /// Unused: the loader calls the context overload for plugins that implement it.
    /// </summary>
    public void ConfigureServices(IServiceCollection services, IConfiguration configuration) { }
}

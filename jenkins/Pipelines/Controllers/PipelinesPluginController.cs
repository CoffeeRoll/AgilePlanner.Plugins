using AgilePlanner.Plugins.Jenkins.Pipelines.Data;
using AgilePlanner.PluginSdk;
using Microsoft.AspNetCore.Mvc;

namespace AgilePlanner.Plugins.Jenkins.Pipelines.Controllers;

/// <summary>
/// Base for this plugin's controllers: audit-user plumbing from the SDK plus the self-migration
/// readiness gate - endpoints answer 503 while the plugin's schema is still migrating (a brief
/// startup window) or permanently if its migration failed (the plugin disables itself; the host
/// and other plugins are unaffected).
/// </summary>
public abstract class PipelinesPluginController(PluginReadiness<PipelinesDbContext> _readiness)
    : PluginControllerBase
{
    /// <summary>
    /// Non-null when the plugin's storage isn't ready; return it as-is.
    /// </summary>
    protected IActionResult? Unready => _readiness.Ready
        ? null
        : StatusCode(503, _readiness.Error is null
            ? "The Pipelines plugin is still preparing its storage - try again in a moment."
            : $"The Pipelines plugin is unavailable (schema migration failed): {_readiness.Error}");
}

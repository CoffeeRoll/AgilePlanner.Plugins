using AgilePlanner.PluginSdk;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using System;

namespace AgilePlanner.Plugins.Mattermost;

/// <summary>Configuration for the Mattermost plugin (section "ResourceProviders:Mattermost").</summary>
public sealed class MattermostOptions
{
    public const string SectionName = "ResourceProviders:Mattermost";

    /// <summary>Base URL the API SERVICE calls Mattermost on. Empty disables the plugin.</summary>
    public string? BaseUrl { get; set; }

    /// <summary>Browser-facing base URL, when it differs from <see cref="BaseUrl"/> — the two
    /// are the same in development, where the API runs on the host and reaches Mattermost at
    /// the address a browser would, but not in a container deployment, where the API takes an
    /// in-network address and only the DM deep links need the public one. Matches the split
    /// <see cref="AgilePlanner.PluginSdk.ProviderEndpointOptions"/> gives the other providers.</summary>
    public string? PublicUrl { get; set; }

    /// <summary>Local (email/password) service account used for user lookups. The companion
    /// container's bootstrap script creates it; see AgilePlanner.Plugins.Mattermost/bootstrap.sh.</summary>
    public string? ServiceUsername { get; set; }

    public string? ServicePassword { get; set; }

    /// <summary>Team name (slug) deep links open conversations in ("agileplanner").</summary>
    public string TeamName { get; set; } = "agileplanner";
}

/// <summary>Plugin entry point: registers the Mattermost member-contact provider.</summary>
public sealed class MattermostPlugin : IAgilePlannerPlugin
{
    public string Name => "Mattermost";

    public void ConfigureServices(IServiceCollection services, IConfiguration configuration)
    {
        services.Configure<MattermostOptions>(configuration.GetSection(MattermostOptions.SectionName));
        // Lookups are best-effort page decoration: fail fast so the Team page never hangs on
        // a down chat service.
        services.AddHttpClient("mattermost-contacts", client => client.Timeout = TimeSpan.FromSeconds(4));
        services.AddScoped<IMemberContactProvider, MattermostContactProvider>();
    }
}

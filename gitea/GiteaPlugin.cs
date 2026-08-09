using AgilePlanner.PluginSdk;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using System;

namespace AgilePlanner.Plugins.Gitea;

/// <summary>Configuration for the Gitea provider (section "ResourceProviders:Gitea").</summary>
public sealed class GiteaOptions : ProviderEndpointOptions
{
    public const string SectionName = "ResourceProviders:Gitea";

    /// <summary>Base URL CI agents use to clone (e.g. the container-network address
    /// "http://gitea.dev.internal:3000"). Gitea advertises clone URLs on its browser-facing
    /// ROOT_URL, which a CI container can't reach — when set, advertised clone URLs are
    /// rebased onto this. Null keeps them as advertised.</summary>
    public string? CloneUrlBase { get; set; }
}

/// <summary>Plugin entry point: registers the Gitea resource provider.</summary>
public sealed class GiteaPlugin
    : IAgilePlannerPluginWithContext, IPluginCapabilityDeclaration, IPluginSettingsDeclaration
{
    public string Name => "Gitea";

    /// <summary>
    /// What an administrator can configure, without editing <c>.env</c> or restarting anything.
    ///
    /// <para>
    /// Every field names the deployment key it falls back to, so this changes nothing for an
    /// existing install: <c>ResourceProviders__Gitea__BaseUrl</c> keeps being the value until
    /// somebody overrides it in the UI. That is what makes settings additive rather than a
    /// migration.
    /// </para>
    /// </summary>
    public PluginSettingsSchema Settings => new()
    {
        Fields =
        [
            new("baseUrl", "Base URL", PluginSettingKind.Url, PluginSettingScope.System,
                Required: true,
                Help: "Where the API reaches Gitea. Pasted links are matched against it.",
                ConfigurationKey: $"{GiteaOptions.SectionName}:BaseUrl"),
            new("publicUrl", "Public URL", PluginSettingKind.Url, PluginSettingScope.System,
                Help: "Browser-facing address, if it differs from the one above.",
                ConfigurationKey: $"{GiteaOptions.SectionName}:PublicUrl"),
            new("cloneUrlBase", "Clone URL base", PluginSettingKind.Url, PluginSettingScope.System,
                Help: "Address CI agents clone from, when they cannot reach the public one.",
                ConfigurationKey: $"{GiteaOptions.SectionName}:CloneUrlBase"),
            new("token", "API token", PluginSettingKind.Secret, PluginSettingScope.System,
                Help: "Used for enrichment and branch creation. An alternative to the credentials below.",
                ConfigurationKey: $"{GiteaOptions.SectionName}:Token"),
            new("username", "Service account", PluginSettingKind.Text, PluginSettingScope.System,
                ConfigurationKey: $"{GiteaOptions.SectionName}:Username"),
            new("password", "Service account password", PluginSettingKind.Secret, PluginSettingScope.System,
                ConfigurationKey: $"{GiteaOptions.SectionName}:Password"),
            new("defaultOrg", "Default organisation", PluginSettingKind.Text, PluginSettingScope.Project,
                Help: "Suggested first when creating a branch for a task in this project."),
        ],
    };

    /// <summary>
    /// Creating a branch from a task links the branch back to the card, so the card shows it in its
    /// references. That link is the only core data Gitea touches — it never reads or writes the card
    /// itself, and a person is always clicking "create branch".
    /// </summary>
    public PluginCapabilityManifest Capabilities => new()
    {
        Required = [PluginCapabilities.GraphWrite],
        RequiresSystemActor = false,
        Rationale = "Links a branch it created back to the task it was created from.",
    };

    public void ConfigureServices(PluginSetupContext context)
    {
        context.Services.Configure<GiteaOptions>(context.Configuration.GetSection(GiteaOptions.SectionName));
        // Enrichment is best-effort: fail fast so attaching never hangs on a down service.
        context.Services.AddHttpClient("resource-provider", client => client.Timeout = TimeSpan.FromSeconds(4));
        context.Services.AddScoped<IResourceProvider, GiteaResourceProvider>();
        // Source-control capability: repo/branch listing + branch creation from tasks.
        context.Services.AddScoped<IRepositoryProvider, GiteaRepositoryProvider>();
        context.Services.AddPluginData<GiteaPlugin>(context.Identity);
        // Reads the schema above, resolved per request. IOptions<GiteaOptions> stays registered
        // above and stays the fallback — this is what makes a value editable at all, since
        // IOptions binds once at startup and cannot see a change made in the UI.
        context.Services.AddPluginSettings<GiteaPlugin>(context.Identity);
    }

    /// <summary>Unused: the loader calls the context overload for plugins that implement it.</summary>
    public void ConfigureServices(IServiceCollection services, IConfiguration configuration) { }
}

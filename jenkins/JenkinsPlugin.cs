using AgilePlanner.Plugins.Jenkins.Pipelines;
using AgilePlanner.Plugins.Jenkins.Pipelines.Data;
using AgilePlanner.PluginSdk;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using System;

namespace AgilePlanner.Plugins.Jenkins;

/// <summary>
/// Configuration for the Jenkins provider (section "ResourceProviders:Jenkins").
/// </summary>
public sealed class JenkinsOptions : ProviderEndpointOptions
{
    public const string SectionName = "ResourceProviders:Jenkins";
}

/// <summary>
/// Plugin entry point: ONE plugin owns everything Jenkins-shaped - the resource provider (job/build
/// refs), the build runner, and the whole Pipelines FEATURE (its own Postgres schema, repositories,
/// services, "PL-n" resource provider, and controllers at api/v1/pipelines, api/v1/stagetemplates,
/// api/v1/resources/pipelines, discovered via application parts). Core knows none of it; the plugin
/// consumes only SDK contracts (IPluginData, IProjectAccess, IPluginGate).
/// </summary>
public sealed class JenkinsPlugin
    : IAgilePlannerPluginWithContext, IPluginCapabilityDeclaration, IPluginSettingsDeclaration
{
    public string Name => "Jenkins";

    /// <summary>
    /// Pipelines are graph nodes: the browse list reads each pipeline's own CI-job ref for its
    /// status, and users attach references to a pipeline. Jenkins never touches work items, and
    /// every operation here is someone opening a page or clicking attach.
    /// </summary>
    public PluginCapabilityManifest Capabilities => new()
    {
        Required = [PluginCapabilities.GraphRead, PluginCapabilities.GraphWrite],
        RequiresSystemActor = false,
        Rationale = "Reads each pipeline's CI-job status from the graph and attaches references to pipelines.",
    };

    /// <summary>
    /// What an administrator can configure without editing <c>.env</c> or restarting. Each field
    /// names the deployment key it falls back to, so an existing install sees no change until
    /// somebody overrides a value here (Specs/FrontendPlugins.md).
    /// </summary>
    public PluginSettingsSchema Settings => new()
    {
        Fields =
        [
            new("baseUrl", "Base URL", PluginSettingKind.Url, PluginSettingScope.System,
                Required: true,
                Help: "Where the API reaches the service. Pasted links are matched against it.",
                ConfigurationKey: "ResourceProviders:Jenkins:BaseUrl"),
            new("publicUrl", "Public URL", PluginSettingKind.Url, PluginSettingScope.System,
                Help: "Browser-facing address, if it differs from the one above.",
                ConfigurationKey: "ResourceProviders:Jenkins:PublicUrl"),
            new("token", "API token", PluginSettingKind.Secret, PluginSettingScope.System,
                ConfigurationKey: "ResourceProviders:Jenkins:Token"),
            new("username", "Service account", PluginSettingKind.Text, PluginSettingScope.System,
                ConfigurationKey: "ResourceProviders:Jenkins:Username"),
            new("password", "Service account password", PluginSettingKind.Secret, PluginSettingScope.System,
                ConfigurationKey: "ResourceProviders:Jenkins:Password"),
            new("callbackUrl", "Callback URL", PluginSettingKind.Url, PluginSettingScope.System,
                Help: "Where Jenkins reaches this API to report builds, so pipelines pages need not poll. Empty: they poll.",
                ConfigurationKey: "ResourceProviders:Jenkins:CallbackUrl"),
        ],
    };

    public void ConfigureServices(PluginSetupContext context)
    {
        var services = context.Services;
        var configuration = context.Configuration;

        services.Configure<JenkinsOptions>(configuration.GetSection(JenkinsOptions.SectionName));
        services.AddHttpClient("resource-provider", client => client.Timeout = TimeSpan.FromSeconds(4));
        services.AddScoped<IResourceProvider, JenkinsResourceProvider>();
        services.AddPluginData<JenkinsPlugin>(context.Identity);
        services.AddPluginSettings<JenkinsPlugin>(context.Identity);
        // Tells the pipelines pages when a build starts or Jenkins reports one (contract 3.6,
        // AgilePlanner Specs/SSE.md), so they reload instead of polling as often.
        services.AddLiveNotices<JenkinsPlugin>(context.Identity);
        // Signs and checks the addresses Jenkins reports builds to (Pipelines/BuildNotices.cs).
        services.AddSingleton<Pipelines.BuildNotices>();
        // CI capability: triggering builds of linked Jenkins jobs. The trigger client is
        // COOKIE-LESS on purpose (Jenkins session cookies are carried per attempt by the
        // runner itself - crumbs are session-bound - and a shared cookie container would
        // bleed one user's session into another's request) and does NOT follow redirects:
        // HttpClient strips the Authorization header when following one, so a redirect from
        // Jenkins or the SSO gateway would silently turn an authenticated call anonymous.
        services.AddHttpClient(JenkinsPipelineRunner.HttpClientName, client => client.Timeout = TimeSpan.FromSeconds(10))
            .ConfigurePrimaryHttpMessageHandler(() => new System.Net.Http.HttpClientHandler
            {
                UseCookies = false,
                AllowAutoRedirect = false,
            });
        services.AddScoped<IPipelineRunner, JenkinsPipelineRunner>();

        // Reads the Workflow API for the live stage view. Separate from the runner:
        // triggering is a write with the user's identity, reading is a poll.
        services.AddHttpClient(Pipelines.WorkflowApiClient.HttpClientName,
            client => client.Timeout = TimeSpan.FromSeconds(8));
        services.AddScoped<Pipelines.WorkflowApiClient>();

        // ---- the Pipelines feature (owned data + API) ----
        // Auto-derived schema + self-migration (advisory lock + readiness + fail-safe).
        services.AddPluginDbContext<PipelinesDbContext>();
        services.AddScoped<IPipelineRepository, PipelineRepository>();
        services.AddScoped<IStageTemplateRepository, StageTemplateRepository>();
        services.AddScoped<IPipelineService, PipelineService>();
        services.AddScoped<IStageTemplateService, StageTemplateService>();
        // "PL-3" refs resolve/search through the shared graph like any provider.
        services.AddScoped<IResourceProvider, PipelineResourceProvider>();
    }

    /// <summary>
    /// Unused: the loader calls the context overload for plugins that implement it.
    /// </summary>
    public void ConfigureServices(IServiceCollection services, IConfiguration configuration) { }
}

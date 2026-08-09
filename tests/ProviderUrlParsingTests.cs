using AgilePlanner.Plugins.Gitea;
using AgilePlanner.Plugins.Jenkins;
using AgilePlanner.PluginSdk;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using System.Security.Claims;

namespace AgilePlanner.Tests;

/// <summary>
/// URL recognition in the Gitea/Jenkins plugins — the rules that decide which pasted links
/// become references and which jobs the runner may trigger. These bit us live (lastBuild
/// suffixes, branch paths), so they stay pinned by tests.
/// </summary>
public class ProviderUrlParsingTests
{
    private sealed class NoHttp : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => throw new InvalidOperationException("no HTTP in unit tests");
    }

    private static JenkinsPipelineRunner Runner(string baseUrl = "http://localhost:8090") =>
        new(Options.Create(new JenkinsOptions { BaseUrl = baseUrl }),
            new NoHttp(),
            NullLogger<JenkinsPipelineRunner>.Instance);

    [Theory]
    [InlineData("http://localhost:8090/job/demo-pipeline/")]
    [InlineData("http://localhost:8090/job/demo-pipeline")]
    [InlineData("http://localhost:8090/job/Test%20Job/lastBuild")] // suffixes are canonicalized away
    [InlineData("http://localhost:8090/job/folder/job/nested/42")]
    public void Jenkins_runner_accepts_job_urls_on_the_configured_host(string url)
        => Assert.True(Runner().CanRun(url));

    [Theory]
    [InlineData("http://elsewhere:8090/job/demo-pipeline/")] // wrong host
    [InlineData("http://localhost:9999/job/demo-pipeline/")] // wrong port
    [InlineData("http://localhost:8090/")] // no job path
    [InlineData("not a url")]
    public void Jenkins_runner_rejects_non_jobs_and_foreign_hosts(string url)
        => Assert.False(Runner().CanRun(url));

    [Fact]
    public async Task Jenkins_runner_reports_unconfigured_instead_of_throwing()
    {
        var result = await Runner(baseUrl: "").TriggerAsync(
            "http://localhost:8090/job/x/", new PipelineRunContext(), CancellationToken.None);
        Assert.False(result.Started);
        Assert.Contains("not configured", result.Message);
    }

    [Fact]
    public async Task Jenkins_runner_provisioning_reports_unconfigured_instead_of_throwing()
    {
        var result = await Runner(baseUrl: "").ProvisionAndRunAsync(
            new PipelineRunContext { ProjectId = 1, PipelineNumber = 2 }, CancellationToken.None);
        Assert.False(result.Started);
        Assert.Contains("not configured", result.Message);
    }

    private static GiteaResourceProvider Gitea() =>
        new(Options.Create(new GiteaOptions { BaseUrl = "http://localhost:3000" }),
            // Settings resolve to the same base URL, so these tests hold whether or not the
            // provider has been prepared — which is the point: URL parsing must not depend on
            // where the configuration came from.
            new FixedSettings<GiteaPlugin>(new() { ["baseUrl"] = "http://localhost:3000" }),
            new NoHttp(),
            NullLogger<GiteaResourceProvider>.Instance);

    /// <summary>A plugin settings accessor that just returns what it was given.</summary>
    private sealed class FixedSettings<TPlugin>(Dictionary<string, string?> _values)
        : IPluginSettings<TPlugin> where TPlugin : IAgilePlannerPlugin
    {
        public Task<string?> GetAsync(string key, long? projectId = null, CancellationToken ct = default)
            => Task.FromResult(_values.GetValueOrDefault(key));

        public Task<IReadOnlyDictionary<string, string?>> GetAllAsync(
            long? projectId = null, CancellationToken ct = default)
            => Task.FromResult<IReadOnlyDictionary<string, string?>>(_values);
    }

    [Theory]
    [InlineData("http://localhost:3000/owner/repo")]
    [InlineData("http://localhost:3000/owner/repo/pulls/7")]
    [InlineData("http://localhost:3000/owner/repo/issues/12")]
    [InlineData("http://localhost:3000/owner/repo/commit/abc123def456")]
    [InlineData("http://localhost:3000/owner/repo/src/branch/main")]
    [InlineData("http://localhost:3000/owner/repo/src/branch/feature/nested-name")] // slashes in branch names
    public void Gitea_provider_claims_urls_on_its_host(string url)
        => Assert.True(Gitea().CanResolve(url));

    [Theory]
    [InlineData("http://github.com/owner/repo")] // foreign host
    [InlineData("http://localhost:3000/")] // no repo path
    public void Gitea_provider_ignores_foreign_or_bare_urls(string url)
        => Assert.False(Gitea().CanResolve(url));

    [Theory]
    [InlineData("""{"roles":["admin","user"]}""", true)]
    [InlineData("""{"roles":["user"]}""", false)]
    [InlineData("not json", false)]
    public void SystemAdmin_parses_the_realm_access_claim(string realmAccess, bool expected)
    {
        var principal = new ClaimsPrincipal(new ClaimsIdentity([new Claim("realm_access", realmAccess)]));
        Assert.Equal(expected, AgilePlanner.ApiService.Services.SystemAdmin.IsSystemAdmin(principal));
    }

    [Fact]
    public void SystemAdmin_denies_when_claim_is_missing()
        => Assert.False(AgilePlanner.ApiService.Services.SystemAdmin.IsSystemAdmin(new ClaimsPrincipal()));
}

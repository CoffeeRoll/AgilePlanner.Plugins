using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Net.Http.Json;
using System.Threading;
using System.Threading.Tasks;
using AgilePlanner.Dtos.Plugins;
using AgilePlanner.IntegrationTests;

namespace AgilePlanner.Plugins.BrowserTests;

/// <summary>
/// Core's running stack, with the plugins under test switched on, and switched back as they were
/// once the run is over.
/// </summary>
/// <remarks>
/// <para>
/// The stack is core's fixture (AuthenticatedApi), started from the core checkout that
/// AgilePlannerCoreDir names, or found running with <c>AGP_TEST_STACK=running</c>. Its plugins are
/// the ones built into that checkout's host, which building this project does for the three
/// tested here.
/// </para>
/// <para>
/// A plugin is on for a project only when it is on for the instance and its capabilities are
/// granted, which on a stack used for development is whatever was last chosen by hand. Each is
/// switched on here with everything it asks for, and the stack's own choices are put back when the
/// run ends: its data persists between runs and is the same data used while developing.
/// </para>
/// </remarks>
public sealed class PluginStack : IAsyncLifetime
{
    public const string PlanningPoker = "AgilePlanner.Plugins.PlanningPoker";
    public const string WikiJs = "AgilePlanner.Plugins.WikiJs";
    public const string Jenkins = "AgilePlanner.Plugins.Jenkins";

    private static readonly string[] UnderTest = [PlanningPoker, WikiJs, Jenkins];

    private readonly List<PluginStateDto> _before = [];

    public PluginStack()
    {
        // What one person does reaches another's page by polling, every three to five seconds in
        // the poker room and lobby, so an assertion about someone else's page gets several polls'
        // worth of time rather than Playwright's five seconds.
        Microsoft.Playwright.Assertions.SetDefaultExpectTimeout(15_000);
    }

    public AuthenticatedApi Api { get; } = new();

    public async ValueTask InitializeAsync()
    {
        await Api.InitializeAsync();

        var loaded = await Api.Admin.GetFromJsonAsync<List<PluginStateDto>>("/api/v1/system/plugins")
            ?? throw new InvalidOperationException("The plugin list came back empty.");
        foreach (var name in UnderTest)
        {
            var plugin = loaded.FirstOrDefault(p => p.Name == name)
                ?? loaded.FirstOrDefault(p => p.AssemblyName == name)
                ?? throw new InvalidOperationException(
                    $"The stack has no '{name}' plugin. Building this project copies it into the host of " +
                    "the core checkout AgilePlannerCoreDir names; check that the stack running is that " +
                    $"checkout's. Loaded: {string.Join(", ", loaded.Select(p => p.AssemblyName))}.");
            _before.Add(plugin);
            await SwitchAsync(plugin.Name, enabled: true,
                plugin.RequiredCapabilities.Concat(plugin.OptionalCapabilities).Distinct().ToList());
        }
    }

    public async ValueTask DisposeAsync()
    {
        try
        {
            foreach (var plugin in _before)
            {
                await SwitchAsync(plugin.Name, plugin.Enabled, plugin.GrantedCapabilities);
            }
        }
        finally
        {
            await Api.DisposeAsync();
        }
    }

    private async Task SwitchAsync(string name, bool enabled, List<string> capabilities)
    {
        var path = $"/api/v1/system/plugins/{Uri.EscapeDataString(name)}";
        (await Api.Admin.PutAsJsonAsync(path, new SetPluginEnabledDto { Enabled = enabled }))
            .EnsureSuccessStatusCode();
        (await Api.Admin.PutAsJsonAsync($"{path}/grants", new SetPluginGrantsDto { Capabilities = capabilities }))
            .EnsureSuccessStatusCode();
    }

    /// <summary>
    /// Waits for a companion service the stack starts beside the app, such as the wiki or Jenkins,
    /// to answer at its published address. The fixture waits for the app alone, and these come up
    /// later: Jenkins in particular takes a minute or more on a cold start.
    /// </summary>
    public static async Task WaitForAsync(string name, Uri address, TimeSpan patience)
    {
        using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(10) };
        using var giveUp = new CancellationTokenSource(patience);
        string last = "no answer";
        while (!giveUp.IsCancellationRequested)
        {
            try
            {
                using var response = await http.GetAsync(address, giveUp.Token);
                if (response.IsSuccessStatusCode)
                {
                    return;
                }
                last = $"{(int)response.StatusCode} {response.ReasonPhrase}";
            }
            catch (Exception e) when (e is HttpRequestException or TaskCanceledException)
            {
                last = e.Message;
            }
            await Task.Delay(TimeSpan.FromSeconds(2), CancellationToken.None);
        }
        throw new TimeoutException($"{name} did not answer at {address} within {patience}: {last}.");
    }
}

[CollectionDefinition(nameof(PluginStackCollection))]
public class PluginStackCollection : ICollectionFixture<PluginStack>;

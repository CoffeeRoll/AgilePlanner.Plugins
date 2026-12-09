using System;
using System.Linq;
using System.Net.Http;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using AgilePlanner.Dtos.Planner;
using AgilePlanner.IntegrationTests;
using Microsoft.Playwright;
using static Microsoft.Playwright.Assertions;

namespace AgilePlanner.Plugins.BrowserTests;

/// <summary>
/// Jenkins: pipelines are written in the app, as code or stage by stage, and run on Jenkins, with
/// each stage's outcome and output read back.
/// </summary>
/// <remarks>
/// Against the real Jenkins the stack runs beside the app, at <see cref="Jenkins"/> behind its
/// sign-in proxy (AgilePlanner.AppHost). A first run creates the pipeline's job there, in a folder
/// named for the project's id.
/// </remarks>
[Collection(nameof(PluginStackCollection))]
public class JenkinsTests(PluginStack stack)
{
    private static readonly Uri Jenkins = new("http://localhost:8090/");

    /// <summary>
    /// A build waits for an executor, and the first one on a new job also waits for Jenkins to
    /// create it. Well inside this on an idle machine, but a cold Jenkins is slow.
    /// </summary>
    private static readonly LocatorAssertionsToBeVisibleOptions BuildPatience = new() { Timeout = 180_000 };

    private readonly Seed _seed = new(stack.Api.Admin);

    /// <summary>What the plugin answers for a pipeline.</summary>
    private sealed record Pipeline(long Id, string RefCode, string Name, string Definition, string? JobUrl);

    private static string Jenkinsfile(params (string Stage, string Says)[] stages) =>
        "pipeline {\n    agent any\n\n    stages {\n"
        + string.Concat(stages.Select(s =>
            $"        stage('{s.Stage}') {{\n            steps {{\n                echo '{s.Says}'\n            }}\n        }}\n"))
        + "    }\n}\n";

    private Task<Pipeline[]> PipelinesAsync(ProjectDto project) =>
        _seed.SendAsync<Pipeline[]>(HttpMethod.Get, $"/api/v1/pipelines?projectId={project.Id}");

    /// <summary>
    /// A pipeline is created from the Pipelines page, written as a Jenkinsfile, and the same
    /// stages are then edited one by one in the visual editor, which writes the file back.
    /// </summary>
    [Fact]
    public async Task APipelineWrittenAsCodeIsEditedStageByStage()
    {
        var project = await _seed.ProjectAsync(Seed.ProjectType.Generic);
        var name = $"Release {Seed.Unique()}";
        var browser = await stack.Api.BrowserAsync();

        await browser.RunAsync(nameof(APipelineWrittenAsCodeIsEditedStageByStage), async page =>
        {
            await page.GotoAsync($"/projects/{project.Id}/board");
            await page.GetByRole(AriaRole.Navigation).GetByRole(AriaRole.Link, new() { Name = "Pipelines" }).ClickAsync();
            var main = page.GetByRole(AriaRole.Main);
            await Expect(main.GetByRole(AriaRole.Heading, new() { Name = "Pipelines" })).ToBeVisibleAsync();

            await main.GetByRole(AriaRole.Button, new() { Name = "New pipeline" }).ClickAsync();
            var dialog = page.GetByRole(AriaRole.Dialog, new() { Name = "New pipeline" });
            await dialog.GetByRole(AriaRole.Textbox, new() { Name = "Name" }).FillAsync(name);
            await dialog.GetByRole(AriaRole.Button, new() { Name = "Create", Exact = true }).ClickAsync();
            await page.WaitForURLAsync(new Regex($"/projects/{project.Id}/pipelines/\\d+$"));

            await main.GetByRole(AriaRole.Button, new() { Name = "Code", Exact = true }).ClickAsync();
            await main.GetByRole(AriaRole.Textbox, new() { Name = "Jenkinsfile (declarative pipeline)" })
                .FillAsync(Jenkinsfile(("Compile", "compiling"), ("Verify", "verifying")));

            await main.GetByRole(AriaRole.Button, new() { Name = "Visual", Exact = true }).ClickAsync();
            var stageNames = main.GetByPlaceholder("Stage name");
            await Expect(stageNames).ToHaveCountAsync(2);
            await Expect(stageNames.Nth(0)).ToHaveValueAsync("Compile");
            await Expect(stageNames.Nth(1)).ToHaveValueAsync("Verify");

            await stageNames.Nth(1).FillAsync("Verify release");
            await main.GetByRole(AriaRole.Button, new() { Name = "Save", Exact = true }).ClickAsync();
            await Expect(main.GetByRole(AriaRole.Button, new() { Name = "Save", Exact = true })).ToBeDisabledAsync();

            // The visual edit is in the file, as the code view and the next reader see it.
            await main.GetByRole(AriaRole.Button, new() { Name = "Code", Exact = true }).ClickAsync();
            await Expect(main.GetByRole(AriaRole.Textbox, new() { Name = "Jenkinsfile (declarative pipeline)" }))
                .ToHaveValueAsync(new Regex("stage\\('Verify release'\\)"));
        });

        var saved = Assert.Single(await PipelinesAsync(project));
        Assert.Equal(name, saved.Name);
        Assert.Contains("stage('Compile')", saved.Definition);
        Assert.Contains("stage('Verify release')", saved.Definition);
        Assert.DoesNotContain("stage('Verify')", saved.Definition);
    }

    /// <summary>
    /// Run from the Pipelines page, a pipeline's first build creates its job on Jenkins and runs
    /// there; its runs page shows each stage pass, and what each one printed.
    /// </summary>
    [Fact]
    public async Task ARunOnJenkinsShowsEachStagePassAndWhatItPrinted()
    {
        await PluginStack.WaitForAsync("Jenkins", new Uri(Jenkins, "api/json"), TimeSpan.FromMinutes(3));
        var project = await _seed.ProjectAsync(Seed.ProjectType.Generic);

        // Said by this run alone: a job left from an earlier stack can share the folder name, and
        // its old builds must not pass for this one.
        var unique = Seed.Unique();
        var pipeline = await _seed.SendAsync<Pipeline>(HttpMethod.Post, "/api/v1/pipelines", new
        {
            projectId = project.Id,
            name = $"Ships {unique}",
            definition = Jenkinsfile(("Build", $"built {unique} <b> & c"), ("Test", $"tested {unique}")),
        });
        var browser = await stack.Api.BrowserAsync();

        await browser.RunAsync(nameof(ARunOnJenkinsShowsEachStagePassAndWhatItPrinted), async page =>
        {
            await page.GotoAsync($"/projects/{project.Id}/pipelines");
            var main = page.GetByRole(AriaRole.Main);
            await Expect(main.GetByText(pipeline.Name)).ToBeVisibleAsync();
            await Expect(main.GetByText("Not run yet")).ToBeVisibleAsync();

            await main.GetByRole(AriaRole.Button, new() { Name = "Run", Exact = true }).ClickAsync();
            await Expect(page.GetByText(new Regex("^Job created; build queued"))).ToBeVisibleAsync();

            await page.GotoAsync($"/projects/{project.Id}/pipelines/{pipeline.Id}/runs");
            await Expect(main.GetByLabel(new Regex("^Build: Passed"))).ToBeVisibleAsync(BuildPatience);
            await Expect(main.GetByLabel(new Regex("^Test: Passed"))).ToBeVisibleAsync(BuildPatience);

            await main.GetByRole(AriaRole.Button, new() { NameRegex = new Regex("^Build: Passed") }).ClickAsync();
            await Expect(main.GetByText($"built {unique} <b> & c")).ToBeVisibleAsync();
            await main.GetByRole(AriaRole.Button, new() { NameRegex = new Regex("^Test: Passed") }).ClickAsync();
            await Expect(main.GetByText($"tested {unique}")).ToBeVisibleAsync();
        });

        // The run linked the pipeline to the job it created, so later runs reuse it.
        var ran = Assert.Single(await PipelinesAsync(project));
        Assert.Contains($"/job/agp-p{project.Id}/job/", ran.JobUrl);
    }
}

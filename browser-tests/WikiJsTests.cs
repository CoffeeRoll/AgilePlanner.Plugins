using System;
using System.Net.Http;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using AgilePlanner.Dtos.Planner;
using AgilePlanner.IntegrationTests;
using Microsoft.Playwright;
using static Microsoft.Playwright.Assertions;

namespace AgilePlanner.Plugins.BrowserTests;

/// <summary>
/// Wiki.js: a requirement's documentation lives on the wiki, is written there from the
/// requirement, and reads back into the app live.
/// </summary>
/// <remarks>
/// Against the real wiki the stack runs beside the app, published at <see cref="Wiki"/>, which the
/// plugin signs in to as the wiki's administrator (AgilePlanner.AppHost).
/// </remarks>
[Collection(nameof(PluginStackCollection))]
public class WikiJsTests(PluginStack stack)
{
    /// <summary>Where the stack publishes the wiki, and so where the plugin's links point.</summary>
    private static readonly Uri Wiki = new("http://localhost:3001/");

    private static readonly Regex OnTheWiki = new("^" + Regex.Escape(Wiki.ToString()));

    private readonly Seed _seed = new(stack.Api.Admin);

    /// <summary>What the plugin answers when it has written a requirement's page.</summary>
    private sealed record WikiPage(string Url, string EditUrl);

    private static Task WikiReadyAsync() =>
        PluginStack.WaitForAsync("Wiki.js", new Uri(Wiki, "healthz"), TimeSpan.FromMinutes(3));

    private Task<RequirementDto> RequirementAsync(ProjectDto project, string title, string body) =>
        _seed.SendAsync<RequirementDto>(HttpMethod.Post, "/api/v1/requirements",
            new CreateRequirementDto { ProjectId = project.Id, Title = title, Body = body });

    /// <summary>
    /// "Edit on Wiki.js" writes the requirement to a wiki page and opens the wiki's editor on it,
    /// and the requirement then shows that page, read back from the wiki.
    /// </summary>
    [Fact]
    public async Task EditOnWikiJsWritesTheRequirementToTheWikiAndShowsItBack()
    {
        await WikiReadyAsync();
        var project = await _seed.ProjectAsync(Seed.ProjectType.Generic);
        var sentence = $"The wiki shows this sentence {Seed.Unique()}.";
        var requirement = await RequirementAsync(project, $"Documented {Seed.Unique()}", $"## Acceptance\n\n{sentence}");
        var browser = await stack.Api.BrowserAsync();

        await browser.RunAsync(nameof(EditOnWikiJsWritesTheRequirementToTheWikiAndShowsItBack), async page =>
        {
            await page.GotoAsync($"/projects/{project.Id}/requirements/{requirement.Id}");
            var main = page.GetByRole(AriaRole.Main);

            // A tab opens at once, and goes to the wiki's editor once the page has been written.
            // The button is named by its tooltip, which says what it will do; its text is the label.
            var editOnWiki = main.GetByRole(AriaRole.Button).Filter(new() { HasText = "Edit on Wiki.js" });
            await Expect(editOnWiki).ToHaveAccessibleNameAsync(new Regex("^Create this page in Wiki\\.js"));
            var editor = await page.RunAndWaitForPopupAsync(() => editOnWiki.ClickAsync());
            await editor.WaitForURLAsync(OnTheWiki);
            await editor.CloseAsync();

            // The linked page becomes the requirement's view. The requirement's own preview shows
            // the same sentence, so the caption is what says it came from the wiki: the two views
            // are never shown together.
            await Expect(main.GetByRole(AriaRole.Button, new() { Name = "Wiki page", Exact = true }))
                .ToHaveAttributeAsync("aria-pressed", "true");
            await Expect(main.GetByText(new Regex("^Live from Wiki\\.js"))).ToBeVisibleAsync();
            await Expect(main.GetByText(sentence)).ToBeVisibleAsync();
            await Expect(editOnWiki).ToHaveAccessibleNameAsync(new Regex("^Open this requirement's wiki page"));

            // The wiki's own page, embedded, rather than the app's rendering of its markdown.
            await main.GetByRole(AriaRole.Button, new() { Name = "Page", Exact = true }).ClickAsync();
            await Expect(main.Locator("iframe[title='Wiki.js page']")).ToHaveAttributeAsync("src", OnTheWiki);
        });
    }

    /// <summary>
    /// A wiki link pasted as a reference is recognised as a wiki page and named for it.
    /// </summary>
    [Fact]
    public async Task APastedWikiLinkBecomesAReferenceNamedForItsPage()
    {
        await WikiReadyAsync();
        var project = await _seed.ProjectAsync(Seed.ProjectType.Generic);
        var documented = await RequirementAsync(project, $"Has a page {Seed.Unique()}", "Written on the wiki.");
        var wikiPage = await _seed.SendAsync<WikiPage>(HttpMethod.Post, "/api/v1/wikijs/requirement-page", new
        {
            projectId = project.Id,
            requirementRef = documented.RefCode,
            projectKey = project.Key,
            title = documented.Title,
            markdown = documented.Body,
        });
        var citing = await RequirementAsync(project, $"Cites the page {Seed.Unique()}", "See the wiki.");
        var browser = await stack.Api.BrowserAsync();

        await browser.RunAsync(nameof(APastedWikiLinkBecomesAReferenceNamedForItsPage), async page =>
        {
            await page.GotoAsync($"/projects/{project.Id}/requirements/{citing.Id}");
            var main = page.GetByRole(AriaRole.Main);
            await main.GetByPlaceholder("Search work items, requirements, Gitea, wiki - or paste any URL\u2026")
                .FillAsync(wikiPage.Url);
            await main.GetByRole(AriaRole.Button, new() { Name = "Add reference", Exact = true }).ClickAsync();

            await Expect(main.GetByText($"{documented.RefCode} {documented.Title}")).ToBeVisibleAsync();
        });
    }
}

using System.Text.RegularExpressions;
using System.Threading.Tasks;
using AgilePlanner.Dtos.Planner;
using AgilePlanner.IntegrationTests;
using Microsoft.Playwright;
using static Microsoft.Playwright.Assertions;
using Account = AgilePlanner.IntegrationTests.WebBrowser.Account;

namespace AgilePlanner.Plugins.BrowserTests;

/// <summary>
/// Planning poker: a facilitator runs a room, the team votes in secret, the votes are revealed
/// together, and the agreed estimate is written to the card.
/// </summary>
/// <remarks>
/// A room is several people at once, so these hold a browser for each: the administrator
/// facilitates, and the seeded member, Bob and Alice join from their own sessions. What one does
/// reaches the others by the page's polling, which is why the assertions about someone else's page
/// wait longer than Playwright's default (PluginStack).
/// </remarks>
[Collection(nameof(PluginStackCollection))]
public class PlanningPokerTests(PluginStack stack)
{
    private const int MemberRole = 0;
    private const int ObserverRole = 2;

    private readonly Seed _seed = new(stack.Api.Admin);

    private static async Task OpenPokerAsync(IPage page, ProjectDto project)
    {
        await page.GotoAsync($"/projects/{project.Id}/poker");
        await Expect(page.GetByRole(AriaRole.Heading, new() { Name = "Planning poker" })).ToBeVisibleAsync();
    }

    /// <summary>Opens the administrator's room from the lobby, as someone joining it does.</summary>
    private static async Task JoinTheAdministratorsRoomAsync(IPage page, ProjectDto project)
    {
        await OpenPokerAsync(page, project);
        await page.GetByRole(AriaRole.Button, new() { NameRegex = new Regex("Default Admin's room") }).ClickAsync();
        await Expect(page.GetByText("Facilitator: Default Admin")).ToBeVisibleAsync();
    }

    /// <summary>Opens a room as its facilitator and picks the card to estimate.</summary>
    private static async Task FacilitateAsync(IPage page, ProjectDto project, CardDto card)
    {
        await OpenPokerAsync(page, project);
        await page.GetByRole(AriaRole.Button, new() { Name = "Create room", Exact = true }).ClickAsync();
        await Expect(page.GetByText("You facilitate")).ToBeVisibleAsync();
        await page.GetByRole(AriaRole.Button, new() { NameRegex = new Regex(Regex.Escape(card.Title)) }).ClickAsync();
    }

    private static ILocator Card(IPage page, string value) =>
        page.GetByRole(AriaRole.Button, new() { Name = value, Exact = true });

    /// <summary>The votes this page shows only as cast, not what they were.</summary>
    private static ILocator HiddenVotes(IPage page) =>
        page.GetByRole(AriaRole.Img, new() { Name = "Voted (hidden)" });

    [Fact]
    public async Task APokerPageIsInEveryProjectsNav()
    {
        var project = await _seed.ProjectAsync();
        var browser = await stack.Api.BrowserAsync();

        await browser.RunAsync(nameof(APokerPageIsInEveryProjectsNav), async page =>
        {
            await page.GotoAsync($"/projects/{project.Id}");
            await page.GetByRole(AriaRole.Link, new() { Name = "Poker", Exact = true }).ClickAsync();

            await Expect(page.GetByRole(AriaRole.Heading, new() { Name = "Planning poker" })).ToBeVisibleAsync();
            await Expect(page.GetByText("No open rooms. Create one above.")).ToBeVisibleAsync();
        });
    }

    /// <summary>
    /// Two people vote. Each sees their own vote and only that the other has voted, until the
    /// facilitator reveals them all at once; the average is then written to the card.
    /// </summary>
    [Fact]
    public async Task ATeamVotesInSecretAndTheEstimateIsWrittenToTheCard()
    {
        var project = await _seed.ProjectAsync();
        await _seed.AddMemberAsync(project, Account.Member, MemberRole);
        await _seed.AddMemberAsync(project, Account.Bob, MemberRole);
        var card = await _seed.CardAsync(project, $"Estimate me {Seed.Unique()}");
        var browser = await stack.Api.BrowserAsync();
        const string name = nameof(ATeamVotesInSecretAndTheEstimateIsWrittenToTheCard);

        await browser.RunAsync(name, async facilitator =>
        {
            await FacilitateAsync(facilitator, project, card);

            await browser.RunAsync($"{name}-member", async member =>
            {
                await JoinTheAdministratorsRoomAsync(member, project);
                await Card(member, "5").ClickAsync();

                await browser.RunAsync($"{name}-bob", async bob =>
                {
                    await JoinTheAdministratorsRoomAsync(bob, project);
                    await Card(bob, "8").ClickAsync();

                    // Each voter sees the other's vote as cast and nothing more; the facilitator,
                    // who has not voted, sees both that way.
                    await Expect(HiddenVotes(member)).ToHaveCountAsync(1);
                    await Expect(HiddenVotes(bob)).ToHaveCountAsync(1);
                    await Expect(HiddenVotes(facilitator)).ToHaveCountAsync(2);
                    await Expect(member.GetByRole(AriaRole.Button, new() { Name = "Reveal votes" })).ToHaveCountAsync(0);

                    await facilitator.GetByRole(AriaRole.Button, new() { Name = "Reveal votes" }).ClickAsync();

                    await Expect(member.GetByText("Average 6.5")).ToBeVisibleAsync();
                    await Expect(HiddenVotes(member)).ToHaveCountAsync(0);
                    await Expect(bob.GetByText("Average 6.5")).ToBeVisibleAsync();
                }, Account.Bob);
            }, Account.Member);

            await facilitator.RunAndWaitForResponseAsync(
                () => facilitator.GetByRole(AriaRole.Button, new() { Name = "Apply 7 pts" }).ClickAsync(),
                response => response.Url.EndsWith("/apply") && response.Request.Method == "POST" && response.Ok);
        });

        Assert.Equal(7, (await _seed.GetCardAsync(card.Id)).StoryPoints);
    }

    /// <summary>
    /// A round with no number in it has nothing to apply. A new round clears everyone's votes,
    /// and ending the room tells the people still in it.
    /// </summary>
    [Fact]
    public async Task ANewRoundClearsTheVotesAndEndingTheRoomTellsEveryone()
    {
        var project = await _seed.ProjectAsync();
        await _seed.AddMemberAsync(project, Account.Member, MemberRole);
        var card = await _seed.CardAsync(project, $"Not sure yet {Seed.Unique()}");
        var browser = await stack.Api.BrowserAsync();
        const string name = nameof(ANewRoundClearsTheVotesAndEndingTheRoomTellsEveryone);

        await browser.RunAsync(name, async facilitator =>
        {
            await FacilitateAsync(facilitator, project, card);

            await browser.RunAsync($"{name}-member", async member =>
            {
                await JoinTheAdministratorsRoomAsync(member, project);
                await Card(member, "?").ClickAsync();
                await Expect(HiddenVotes(facilitator)).ToHaveCountAsync(1);

                await facilitator.GetByRole(AriaRole.Button, new() { Name = "Reveal votes" }).ClickAsync();
                await Expect(facilitator.GetByText("No numeric votes")).ToBeVisibleAsync();
                await Expect(facilitator.GetByText("1 flagged for discussion / more info")).ToBeVisibleAsync();
                await Expect(facilitator.GetByRole(AriaRole.Button, new() { NameRegex = new Regex("^Apply") })).ToHaveCountAsync(0);

                await facilitator.GetByRole(AriaRole.Button, new() { Name = "New round" }).ClickAsync();
                await Expect(member.GetByText("No votes yet.")).ToBeVisibleAsync();

                await facilitator.GetByRole(AriaRole.Button, new() { Name = "End session" }).ClickAsync();
                await Expect(facilitator.GetByText("No open rooms. Create one above.")).ToBeVisibleAsync();
                await Expect(member.GetByText("This room has ended or is no longer available.")).ToBeVisibleAsync();
            }, Account.Member);
        });
    }

    /// <summary>
    /// Someone who may only read the project sees a room open in the lobby and can watch it, but
    /// has no deck to vote with and cannot steer the room.
    /// </summary>
    [Fact]
    public async Task AnObserverWatchesARoomButCannotVote()
    {
        var project = await _seed.ProjectAsync();
        await _seed.AddMemberAsync(project, Account.Alice, ObserverRole);
        var card = await _seed.CardAsync(project, $"Look but do not vote {Seed.Unique()}");
        var browser = await stack.Api.BrowserAsync();
        const string name = nameof(AnObserverWatchesARoomButCannotVote);

        await browser.RunAsync(name, async observer =>
        {
            await OpenPokerAsync(observer, project);
            await Expect(observer.GetByText("No open rooms. A project member can start one.")).ToBeVisibleAsync();
            await Expect(observer.GetByRole(AriaRole.Button, new() { Name = "Create room" })).ToHaveCountAsync(0);

            await browser.RunAsync($"{name}-facilitator", async facilitator =>
            {
                await FacilitateAsync(facilitator, project, card);

                // The lobby the observer already has open finds the new room by itself.
                await observer.GetByRole(AriaRole.Button, new() { NameRegex = new Regex("Default Admin's room") }).ClickAsync();
                await Expect(observer.GetByText("Votes (0)")).ToBeVisibleAsync();
                await Expect(observer.GetByText("Your vote")).ToHaveCountAsync(0);
                await Expect(Card(observer, "5")).ToHaveCountAsync(0);
                await Expect(observer.GetByRole(AriaRole.Button, new() { NameRegex = new Regex(Regex.Escape(card.Title)) }))
                    .ToBeDisabledAsync();
            });
        }, Account.Alice);
    }
}

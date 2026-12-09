# Plugin browser tests

Playwright tests for the plugins that one person working alone rarely exercises: planning poker,
which needs several people at once, and the Wiki.js and Jenkins integrations, which need the
services they integrate with. They drive the app in a browser against core's local stack, with
these plugins loaded into it and the real Wiki.js and Jenkins the stack runs beside it.

| Class | What it covers |
| --- | --- |
| `PlanningPokerTests` | A room with a facilitator, two voters and an observer, each in their own browser: votes hidden until revealed, the average, applying the estimate to the card, a new round, ending the room |
| `WikiJsTests` | "Edit on Wiki.js" writes a requirement to a wiki page and opens the wiki's editor, and the requirement then shows the page read back from the wiki; a pasted wiki link becomes a reference named for its page |
| `JenkinsTests` | A pipeline written as a Jenkinsfile and then edited stage by stage; a run on Jenkins that creates the pipeline's job, with each stage's outcome and what it printed |

## Running

You need core checked out beside this repository as `../AgilePlanner`, a container runtime, and
the plugin frontends built:

```bash
npm install && npm run build      # at the repository root
cd browser-tests
dotnet run                        # starts the stack, runs everything, stops the stack
dotnet run -- --filter-class "*PlanningPokerTests"
```

- **Run from this directory.** `global.json` here pins the SDK that core pins. Built with a
  newer SDK, core's projects rebuild with different output, and the AppHost's is incomplete.
- **The harness is core's own.** `AuthenticatedApi`, `WebBrowser` and `Seed` are compiled in from
  `AgilePlanner.IntegrationTests` in the core checkout, so the notes in core's README apply here
  too: the seeded accounts, the ports, the first run installing Chromium, the screenshot and trace
  a failing test leaves in `bin/Debug/net10.0/TestResults/e2e`, and `AGP_E2E_HEADED=1` to watch.
- **Building this project builds the plugins into that core checkout's host**, in
  `AgilePlanner.ApiService/plugins`, so the stack it starts loads them.
- **Another core checkout** is chosen with `AgilePlannerCoreDir`, relative to the repository
  root: `dotnet build -p:AgilePlannerCoreDir=../AgilePlanner-feature`, or set it in the
  environment. It applies to every plugin build, so the plugins land in that checkout's host
  and not in `../AgilePlanner`.
- **The run turns the three plugins on, with every capability they ask for, and puts each one
  back as it was when it ends** (`PluginStack`). Each test makes its own project, so none depends
  on another, and anyone the test needs is added to it as a member or an observer.

## Writing tests: use a running stack

Starting the stack takes minutes. While writing a test, start it once from the core checkout and
point the tests at it:

```bash
# in ../AgilePlanner, after building the plugins into it
dotnet run --project AgilePlanner.AppHost

# here, in another terminal
dotnet build --no-dependencies
AGP_TEST_STACK=running dotnet run --no-build -- --filter-class "*JenkinsTests"
```

`--no-dependencies` builds only this project. The running API holds the plugin assemblies open,
so a full build fails on the copy into its host, on purpose (`Directory.Build.props` explains
why). To change a plugin, stop the stack, build, and start it again.

## Multiple users

`WebBrowser.RunAsync` signs in a fresh browser context each time it is called. Nesting calls puts
several people on the page at once, each signed in as their own account:

```csharp
await browser.RunAsync(nameof(MyTest), async facilitator =>
{
    // ... the administrator opens a room
    await browser.RunAsync(nameof(MyTest) + "-member", async member =>
    {
        // ... the member joins it and votes
    }, Account.Member);
});
```

The member has to belong to the project first (`Seed.AddMemberAsync`). A failure saves a
screenshot and a trace for each person, named after the name given to each call.

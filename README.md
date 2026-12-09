# AgilePlanner.Plugins

The first-party AgilePlanner plugins. One directory per plugin, each built against the **published
SDK packages**, exactly as a third-party plugin is.

| Directory | Plugin | Owns tables | Frontend |
| --- | --- | --- | --- |
| `gitea/` | Gitea | no | yes |
| `jenkins/` | Jenkins | yes | yes |
| `wikijs/` | Wiki.js | no | yes |
| `planningpoker/` | Planning poker | yes | yes |

## The plugins

Each has a README of its own describing what it provides and what it needs.

| Plugin | What it is | External service | Own schema | Frontend |
|---|---|---|---|---|
| [Gitea](gitea/README.md) | Repositories and branches as work-item references, plus branch creation from a task | Gitea | no | yes |
| [Jenkins](jenkins/README.md) | The whole Pipelines feature: editor, stage library, running, live run view | Jenkins | yes | yes |
| [Wiki.js](wikijs/README.md) | Wiki pages as references, rendered inline, with page provisioning | Wiki.js | no | yes |
| [Planning Poker](planningpoker/README.md) | Team estimation sessions writing story points back | none | yes | yes |
| [Triage](triage/README.md) | Triage fields and a deadline on new bugs; the reference example for extending a work item | none | no | no |

## Why these are not in core

Because a plugin built inside the core repository proves nothing. Every contract gap is invisible
there: a type the SDK forgot to export is reachable anyway, since the whole solution is present.
Here the contract arrives as packages, so a gap fails the build.

**No project here may reference `../AgilePlanner` by path.** The dev inner-loop copy target is the
one exception, and it only writes build output into a sibling checkout; nothing compiles against it.

The same reasoning applies within this repository: **no plugin may import from another.** A shared
helper here is something a genuine third-party plugin could not have, and it would keep building
while telling you nothing. `Directory.Build.props` holds shared *settings* for that reason, and no
shared code.

## Building

The SDKs are unpublished, so they come from the workspace feed that core produces. The
repositories need to be siblings.

```powershell
# in ../AgilePlanner
./pack-local-feed.ps1     # NuGet -> ../local-feed/nuget
npm run pack:sdk          # npm   -> ../local-feed/npm
```

Then here:

```bash
dotnet build gitea/AgilePlanner.Plugins.Gitea.csproj -c Release   # one plugin
npm install && npm run build                                       # every frontend
```

`npm run build -- --out <dir>` also stages each frontend as `<dir>/<AssemblyName>/web/`, which is
the layout the API expects under `plugins/`.

## Browser tests

`browser-tests/` drives planning poker, Wiki.js and Jenkins in a browser against core's local
stack, with several people signed in at once where a feature needs them, and the real Wiki.js and
Jenkins behind the integrations. See [browser-tests/README.md](browser-tests/README.md).

## Installing into a deployment

A plugin is one install unit: its assembly, its `.deps.json`, and its `web/` bundle in one
directory named after the assembly:

```
plugins/
  AgilePlanner.Plugins.Gitea/
    AgilePlanner.Plugins.Gitea.dll
    AgilePlanner.Plugins.Gitea.deps.json
    web/
      plugin-<hash>.js
      plugin.json
```

Drop that into the API's plugins volume (`Plugins__Directory`) and restart the API. Backend plugins
load once at startup, so a restart is required; the frontend half is picked up on the next page load.

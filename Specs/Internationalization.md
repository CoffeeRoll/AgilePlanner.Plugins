# Translating the plugins

**Status:** Phases 1 to 3 are built: the mechanism in core as contract 3.2, and all five plugins
translated in release 2.6.0. Phase 4, the template, is next; phase 5 is optional.

**Scope:** the plugin half of the internationalization work. Core has built the mechanism and moved all of its own text
into catalogs (core `Specs/Internationalization.md`, phases 1 to 5), and it deferred the plugins
on purpose (core section 7). This spec does the same work for them: give plugins a way to
translate, move the five first-party plugins' text into catalogs, put codes on their server
messages, and start the template off the same way. en-US stays the only locale, as in core. The
goal is the same too: adding a language later is a translation job, for a plugin as much as for
core.

**Relates to:** in core, `Specs/Internationalization.md` (sections 2.4, 5, 7 and 8.3, which this
builds on), `Specs/FrontendPlugins.md` and `Specs/PluginPublishing.md` (how plugins are built,
served and versioned), and `Specs/DtoContractPackaging.md` (what a contract change costs).

---

## 1. What is true today

As surveyed before phase 1, and kept as the record of what the work started from.

### 1.1 A plugin has no way to translate

The host hands a plugin one thing when it constructs it:

```ts
export interface PluginHost {
  /** The plugin's own id, as declared in its manifest. */
  id: string;
}
```

There is no locale and no `t`. The modules the host shares with plugins (`SHARED_MODULES` in core's
`plugin-sdk/build.ts`) do not include `i18next` or `react-i18next` either, so a plugin that bundled
its own copy would get a second instance that does not know what language the reader chose.
Everything a plugin shows is English, fixed at build time.

### 1.2 How much text there is

Counted with core's own detector for untranslated text (the `findText` behind core's
`untranslated.test.ts`), run over each plugin's `web/src`:

| Plugin | Literal display strings | Where most of them are |
| --- | --- | --- |
| Jenkins | 239 | `PipelineEditor.tsx` 75, `PipelinesPage.tsx` 71, `StageLibrary.tsx` 32 |
| Planning poker | 59 | `PokerPage.tsx` 44 |
| Gitea | 20 | `index.tsx` |
| Wiki.js | 17 | `index.tsx` |
| Triage | 0 | no frontend |
| **Total** | **335** | |

Two kinds of string in that count need care:

- **Sentences split around a value**, such as Gitea's "Branch *name* created", then a link "view
  in Gitea". A translator needs the whole sentence, so these need rich text (core's `Trans` rules).
- **Text that is not interface:** Jenkins writes Jenkinsfile snippets (`make build`,
  `junit 'reports/**/*.xml'`). They stay as they are, marked exempt.

### 1.3 Text the host shows for a plugin

Some of a plugin's words are rendered by core, not by the plugin:

| What | Declared in | Shown by |
| --- | --- | --- |
| Navigation and tab labels ("Pipelines", "Poker", "Wiki page") | the plugin's frontend, as strings when its factory runs | core's project menu and requirements editor |
| Settings fields: label, help, options (Gitea 7, Jenkins 5, Wiki.js 5) | the plugin's backend, `PluginSettingField` | core's plugin settings pages |
| Card fields: the section heading, labels, placeholders, options (Triage: the heading "Triage", 4 fields, 9 options) | the plugin's backend, `ICardFieldContributor` | core's card editor |
| Name, summary, and why each permission is wanted | `catalog.json`, written by `tools/CatalogGenerator` | core's install dialog, before the plugin is installed |

The labels from the frontend are also a staleness trap: a string worked out once, when the factory
runs, cannot follow a change of language without a reload (core section 7.3).

### 1.4 Server messages

The plugin backends answer a refusal the way core did before it moved to ProblemDetails: with a
bare string. There are 15 of them: `BadRequest("...")`, `NotFound("...")`, and
`StatusCode(503, ...)` while a plugin's database is not ready yet. Gitea has 4, Planning poker 4,
Wiki.js 4 and Jenkins 3. (The first count said 14 and missed Wiki.js's 404.)

The Jenkins runner also returns English inside successful responses, from 13 places, as
`PipelineRunResult.Message` ("Jenkins is not configured.", "Build queued by ..."), and the pipelines
page shows them as they come. So does its Workflow API client, from 3 more, which this survey
missed: why the run view has nothing to show (no access, a status, unreachable). Phase 3 coded
them with the runner's.

### 1.5 Problems core already fixed, still here

- **Errors read by hand.** 7 call sites (Gitea 1, Jenkins 5, Wiki.js 1) read an error as
  `e instanceof Error ? e.message : "Something went wrong."`. An RTK Query rejection is never an
  `Error`, so the server's message is replaced by the generic one. Core fixed this in phase 5,
  step 1, and `apiErrorMessage` is already exported by the SDK.
- **Dates in the browser's locale.** 6 calls to `toLocaleString()` or `toLocaleDateString()` format
  in the browser's language, not the app's, which is the bug core fixed in phase 3 (core 2.2). The
  SDK exports core's `timeAgo` but not `formatDate`.
- **Spelling.** Gitea's settings say "Default organisation". Core's spelling guard does not reach
  this repository.

### 1.6 Versions

The plugins build against contract 3.0.1 (`AgilePlannerSdkVersion` in `Directory.Build.props`, and
`^3.0.0` of `@agileplanner/plugin-sdk`). Core is at 3.1.0, which added `ApiError` and
`PluginControllerBase.Invalid(ApiError)` to the SDK, but 3.1.0 is not published to the feed yet.

---

## 2. Decisions

### 2.1 One catalog per plugin, in the plugin, under its package id

A plugin owns its words, as core section 7.2 decided: its catalogs ship in its package, never in
core, so a plugin can be translated without a core release.

- **The namespace is the plugin's package id:** `AgilePlanner.Plugins.Gitea`,
  `AgilePlanner.Plugins.Triage`, and so on. A feed already makes a package id unique across
  publishers, where a short id such as `gitea` is unique only among the plugins one deployment
  happens to install. And every plugin has one, with a frontend or without.
- **One file per locale, at the package's root:** `locales/en-US.json`, beside the plugin's
  assembly rather than in `web/`. The pack step puts it in the package, and the installer unpacks
  it with everything else. Out of `web/`, a plugin with no frontend, such as Triage, ships its
  catalog exactly as the others do.
- **Served by the host** from a new endpoint beside the frontend assets,
  `/api/v1/plugins/<package>/locales/<locale>.json`, with the plugin's version in the URL so it can
  be cached for good, as the bundles are.
- **Fetched, not bundled** (core 7.2): while the app starts, the host loads each enabled plugin's
  catalog for the active locale into its own i18next instance, under the plugin's namespace. That
  happens before it constructs the plugins, so a plugin's first render already has its words. A
  change of language loads the other files.

One file then serves all three readers: the plugin's own components, the host showing the plugin's
labels, and the plugin's server messages. A translator gets one file per plugin per language, and
a plugin cannot end up translated in one place and English in another.

### 2.2 Plugins get the same tools as core

A plugin can do with its text whatever core can, with the same tools, so nothing the app does with
its words is out of a plugin's reach. Its catalog loads into the host's own i18next instance, so
plurals, nesting, and core's `lowercase` and `day` formatters work in a plugin's sentences exactly
as they do in core's. The tools come from the SDK, bound to the plugin's namespace:

- **`useTranslation()` and `Trans`**: the hook and the component core's own pages use, so a plugin
  component reads the way a core one does (`const { t } = useTranslation();`), and its rich text
  follows the rules core learned: values go in as children, and no tag is named after an element
  HTML keeps empty. The namespace comes from a React context the host puts around every component a
  plugin contributes (routes, slots, card and requirement actions, tabs), so a component never names
  its own plugin.
- **`PluginHost.locale` and `PluginHost.t(key, values)`**, for code that runs outside a component
  (core 7.1).
- **Lazy labels:** `label: string | (() => string)` on `ProjectNavItem` and
  `RequirementTabExtension` (core 7.3). The host calls the function when it renders, so the label
  follows the language. This ships in the same release as `t`, for the reason core 7.3 gives: `t` on
  its own invites `label: host.t("...")`, which reads well and can never follow a change.
- **`formatDate` and `formatList`**, core's locale-aware helpers, so a plugin's dates read the way
  the rest of the app writes them.

They come through the SDK rather than from `react-i18next` itself, which stays out of
`SHARED_MODULES`. Imported directly, that library's version would become part of the plugin
contract, and a plugin could reach the host's i18next instance and change the reader's language.
That is the one thing a plugin does not get: it reads the language, and the reader chooses it.

### 2.3 The host shows a plugin's labels from conventional keys

Labels the host shows on a plugin's behalf need no new member in the backend SDK. The host looks
them up in the plugin's catalog under keys built from field keys, which are stored data and so
already stable:

| Label | Key in the plugin's catalog |
| --- | --- |
| A settings field's label, help, one option | `settings.<field>.label`, `settings.<field>.help`, `settings.<field>.options.<value>` |
| The heading above a plugin's card fields, from `ICardFieldContributor.DisplayName` | `fields.title` |
| A card field's label, placeholder, one option | `fields.<field>.label`, `fields.<field>.placeholder`, `fields.<field>.options.<value>` |

For Triage, that is everything the host shows for it: the heading "Triage", the Severity, Triage
outcome, Triage notes and Triage due by fields, and the options of the first two.

When a key is missing, the host shows the English the backend sent, so nothing a plugin declares
can show up blank. An option is translated for display only: the value stored is the value
declared, so translating Triage's "Needs info" never changes what is saved.

To know which catalog to look in, the DTOs that carry these labels gain the plugin's package id
(`PluginSettingsDto`, `CardFieldContributorDto`). Additive, so a contract minor.

### 2.4 Server messages get codes under the plugin's prefix

The same rule as core's phase 5: a message a user reads carries a code, its values, and the
English.

- **Refusals:** plugin controllers answer with `Invalid(ApiError)` (contract 3.1), or with
  `Problem(ApiError, status)` for a 404 or the 503, which 3.2 adds. A code is the
  plugin's package id, a colon, and a name: `AgilePlanner.Plugins.PlanningPoker:sessionNotOpen`.
  The colon is i18next's own separator between a namespace and a key, so a code reads as what it
  is looked up under, and the dots inside a package id cannot be taken for the code's. Each plugin
  declares its codes next to their English in one factory class, as core does in
  `AgilePlanner.ApiService/Errors`.
- **The 503 while a plugin's database is not ready** becomes a coded refusal too.
- **The Jenkins runner's results** carry a coded message beside the English one, as core's
  successful responses do (`...Coded` beside the English member). Plugin DTOs belong to the plugin
  rather than to the host's contract, but the same rule keeps a stale frontend working through an
  update.
- **The client:** `apiErrorMessage` and `apiMessageText` learn that a code with a colon is looked
  up as `errors.<name>` in the namespace before the colon. `apiErrorMessage` was already in the
  SDK; 3.2 exports `apiMessageText` beside it, which the first draft wrongly took to be there.
- **Text from an external tool stays as given.** A message Jenkins or Gitea sent is passed on as an
  argument, the way core passes an exception's text, because it is that tool's diagnostic.

### 2.5 Catalog metadata waits, as in core

A plugin's name, summary and permission reasons in `catalog.json` are shown in the install dialog,
before the plugin is installed, so the plugin's own catalog has not been loaded yet. Translating
them needs a map from locale to text in `catalog.json`, which the catalog generator would write
from each plugin's locale files. It is an administrator's screen, and the change is additive
whenever it is made. Core deferred the same thing (core 7.4); this spec makes it the last, optional
phase.

### 2.6 The pseudo-locale covers plugins

When core's en-XA pseudo-locale is on, the host pseudoizes each plugin's catalog as it loads it.
Any plugin text still in English then stands out on a screen, the way core's did during phase 4,
and that is how a plugin change is checked on the cluster.

---

## 3. Contract changes

All additive, so a minor: the contract goes from 3.1 to 3.2, and `SDK_MAJOR` stays 3.

| Where | Change |
| --- | --- |
| Frontend SDK | `PluginHost.locale`, `PluginHost.t`, `useTranslation`, `Trans`, `formatDate`, `formatList`, `apiMessageText`, and labels that may be functions |
| Plugin package | `locales/<locale>.json` at its root is the plugin's catalog |
| Host API | an endpoint serving each enabled plugin's catalogs; `FrontendPluginDto`, `PluginSettingsDto` and `CardFieldContributorDto` gain the plugin's package id |
| Backend SDK | `PluginControllerBase.Problem(ApiError, status)`, for a coded 404 or 503 (`Invalid(ApiError)` came with 3.1) |

**Order of release.** The host's load-time gate refuses a plugin built against a newer minor than
the host has, so core ships 3.2 first. A 3.2 host still loads plugins built against 3.0 and 3.1:
they just stay in English. Then the 3.2 packages are published, this repository moves to them
(`AgilePlannerSdkVersion`, and the `@agileplanner/plugin-sdk` range), and every plugin's
`PluginVersion` goes up, because every plugin changes.

---

## 4. Guards in this repository

Core's guards stop at core's own source. This repository gets the same ones, run by the same
`npm test` and `dotnet test` that already run here. They are built in `tests/i18n` and
`tests/PluginTextTests.cs`, and each was shown to fail with a mutant. Core's detector reads with
the TypeScript parser, which TypeScript 7 does not have, so `tests/` is a workspace of its own with
TypeScript 6:

| Guard | Fails when |
| --- | --- |
| Untranslated text (core's `findText`, over every plugin's `web/src`) | a literal string is shown to a reader. `i18n-exempt:` with a reason marks the rest, such as Jenkinsfile snippets |
| Catalogs, per plugin | a key is never used, a plural lacks either English form, or a tag is named after an element HTML keeps empty |
| Declared labels, per plugin | a settings field, a card field or a card-field heading the backend declares has no entry (label, help, placeholder, option) in the catalog |
| Codes, per plugin (core's `ApiErrorTests` pattern) | a code has no sentence, a sentence has no code, or a sentence names a value its code does not send |
| Error reading (core's `errorReading.test.ts`) | a component reads an error by hand instead of through `apiErrorMessage` |
| Locale formatting (core's `localeFormatting.test.ts`) | a plugin calls `toLocale...` or `Intl` itself |
| Spelling (core's phase 1 guard) | a British spelling appears in a plugin |
| Refusal shape (core's `ErrorShapeTests`) | a plugin controller answers with `BadRequest(...)`, `NotFound(...)` or `StatusCode(...)` carrying a string |

Each one is shown to fail before it is trusted, as `Specs/CodeStandards.md` 1.4 in core asks.

---

## 5. Phases

| Phase | What | Repository |
| --- | --- | --- |
| 1 | The mechanism: the SDK additions in section 3, the host serving, loading and pseudoizing plugin catalogs, plugin codes in `apiErrorMessage`, and the host showing plugin labels from their keys. The SDK's `ApiError` documentation changes too: its example code (`triage.queueFull`) predates section 2.4. Contract 3.2, proven on a test plugin inside core's tests. | core |
| 2 | Publish the 3.2 packages and build this repository against them, then Wiki.js first, as the proof: the smallest frontend (17 strings, 3 refusals), its settings labels, and every guard in section 4. | this repo |
| 3 | The rest, one commit per plugin: Gitea, Planning poker, Triage (its card-field section), then Jenkins, the largest, as two commits (its pages, then the runner's messages). One PR, the way core's phase 4 finished. | this repo |
| 4 | The template: every new plugin starts with a catalog, `useTranslation`, and the guards. | `AgilePlanner.Plugin.Template` |
| 5 | Optional: the catalog's name, summary and permission reasons in other languages (section 2.5). | this repo |

Contract 3.1 is not published on its own. Phase 1 moves the contract to 3.2 anyway, so the
packages are published once, at the start of phase 2, with everything plugins need.

Phases 2 and 3 fix the problems in section 1.5 as they go, in the files they are already changing.

Each phase is deployed to the dev cluster, and checked there with the pseudo-locale on.

Phases 2 and 3 went as one PR, a commit per plugin, with Jenkins as two. The 3.2 packages are
published once core's last 3.2 addition (`Problem(ApiError, status)` and `apiMessageText`) is in
dev, rather than at the start, so nothing found while translating the plugins needs a 3.3.

---

## 6. Out of scope

- A second locale. There is still none.
- The user's data and what tools report: repository and branch names, Jenkins job output, wiki page
  titles. They are not interface text.
- Model-binding errors and log lines, as in core.

---

## 7. Decided

The three questions the first draft asked, answered on 2026-10-18:

1. **The namespace is the full package id**, not the manifest's short id (sections 2.1 and 2.4).
2. **Triage translates everything the host shows for it:** the "Triage" heading above its fields,
   Severity, Triage outcome, Triage notes and Triage due by, and their options (section 2.3). Its
   catalog sits at the package's root, where every plugin's does, so it needs no `web/` folder
   (section 2.1).
3. **Plugins get the same `Trans` as core, and the same `useTranslation`,** so there is no gap
   between what a plugin can do with its text and what the app can (section 2.2).

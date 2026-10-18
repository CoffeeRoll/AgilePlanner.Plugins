# Translating the plugins

**Status:** Design. Nothing here is built.

**Scope:** the plugin half of AP-26. Core has built the mechanism and moved all of its own text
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
| Card fields: label, placeholder, options (Triage: 4 fields, 9 options) | the plugin's backend, `CardFieldDefinition` | core's card editor |
| Name, summary, and why each permission is wanted | `catalog.json`, written by `tools/CatalogGenerator` | core's install dialog, before the plugin is installed |

The labels from the frontend are also a staleness trap: a string worked out once, when the factory
runs, cannot follow a change of language without a reload (core section 7.3).

### 1.4 Server messages

The plugin backends answer a refusal the way core did before it moved to ProblemDetails: with a
bare string. There are 14 of them: `BadRequest("...")`, `NotFound("...")`, and
`StatusCode(503, ...)` while a plugin's database is not ready yet. Gitea has 4, Planning poker 4,
Jenkins 3 and Wiki.js 3.

The Jenkins runner also returns English inside successful responses, from 13 places, as
`PipelineRunResult.Message` ("Jenkins is not configured.", "Build queued by ..."), and the pipelines
page shows them as they come.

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

### 2.1 One catalog per plugin, in the plugin, under the plugin's id

A plugin owns its words, as core section 7.2 decided: its catalogs ship in its package, never in
core, so a plugin can be translated without a core release.

- **One file per locale:** `web/locales/en-US.json`. The plugin's build copies it beside the bundle
  with a content hash in its name and lists it in `plugin.json`, the way it already lists the
  bundle.
- **Fetched, not bundled** (core 7.2): while the app starts, the host loads each enabled plugin's
  catalog for the active locale into its own i18next instance, as a namespace named after the
  plugin's id. That happens before it constructs the plugins, so a plugin's first render already
  has its words. A change of language loads the other files.
- **The id is the manifest's id:** `gitea`, `jenkins`, `planningpoker`, `triage`, `wikijs`. It is
  already unique and already what the host scopes a plugin by.
- **A backend-only plugin gets a manifest too.** Triage has no frontend, but its card fields have
  labels. It ships a `web/plugin.json` with an id and its locales and no `entry`. The assets
  endpoint and the loader learn that a manifest with no entry means "catalog only".

One file then serves all three readers: the plugin's own components, the host showing the plugin's
labels, and the plugin's server messages. A translator gets one file per plugin per language, and
a plugin cannot end up translated in one place and English in another.

### 2.2 The SDK speaks for i18next

Plugins do not import i18next. Sharing `react-i18next` through `SHARED_MODULES` would make a
third-party library's API part of our contract, so its next major would become ours. The SDK wraps
it instead:

- **`PluginHost.locale` and `PluginHost.t(key, values)`**, scoped to the plugin's namespace (core
  7.1), for code that runs outside a component.
- **`usePluginText()`**, a hook that returns `t` and the locale and re-renders when the language
  changes. It finds the plugin from a React context the host puts around every component a plugin
  contributes: routes, slots, card and requirement actions, tabs. So a component never needs telling
  whose plugin it belongs to.
- **`PluginTrans`**, for sentences with a link or emphasis inside them. Same rules as core's
  `Trans`: values go in as children, and no tag is named after an element HTML keeps empty.
- **Lazy labels:** `label: string | (() => string)` on `ProjectNavItem` and
  `RequirementTabExtension` (core 7.3). The host calls the function when it renders, so the label
  follows the language. This ships in the same release as `t`, for the reason core 7.3 gives: `t` on
  its own invites `label: host.t("...")`, which reads well and can never follow a change.
- **`formatDate` and `formatList`**, core's locale-aware helpers, so a plugin's dates read the way
  the rest of the app writes them.

### 2.3 The host shows a plugin's labels from conventional keys

Labels the host shows on a plugin's behalf need no new member in the backend SDK. The host looks
them up in the plugin's catalog under keys built from field keys, which are stored data and so
already stable:

| Label | Key in the plugin's catalog |
| --- | --- |
| A settings field's label, help, one option | `settings.<field>.label`, `settings.<field>.help`, `settings.<field>.options.<value>` |
| A card field's label, placeholder, one option | `fields.<field>.label`, `fields.<field>.placeholder`, `fields.<field>.options.<value>` |

When a key is missing, the host shows the English the backend sent, so nothing a plugin declares
can show up blank. An option is translated for display only: the value stored is the value
declared, so translating Triage's "Needs info" never changes what is saved.

To know which catalog to look in, the DTOs that carry these labels gain the plugin's id
(`PluginSettingsDto`, `CardFieldContributorDto`). Additive, so a contract minor.

### 2.4 Server messages get codes under the plugin's prefix

The same rule as core's phase 5: a message a user reads carries a code, its values, and the
English.

- **Refusals:** plugin controllers answer with `Invalid(ApiError)` (contract 3.1). A code starts
  with the plugin's id, then a name: `planningpoker.sessionNotOpen`. Each plugin declares its codes
  next to their English in one factory class, as core does in `AgilePlanner.ApiService/Errors`.
- **The 503 while a plugin's database is not ready** becomes a coded refusal too.
- **The Jenkins runner's results** carry a coded message beside the English one, as core's
  successful responses do (`...Coded` beside the English member). Plugin DTOs belong to the plugin
  rather than to the host's contract, but the same rule keeps a stale frontend working through an
  update.
- **The client:** `apiErrorMessage` and `apiMessageText` learn that a code beginning with a loaded
  plugin's id is looked up as `errors.<rest of the code>` in that plugin's namespace. The plugin
  frontends already use these functions through the SDK, so they gain this without any change.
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
| Frontend SDK | `PluginHost.locale`, `PluginHost.t`, `usePluginText`, `PluginTrans`, `formatDate`, `formatList`, and labels that may be functions |
| Plugin build (core's `plugin-sdk/build.ts`) | copies `locales/*.json` with hashed names and lists them in `plugin.json` |
| Manifest | gains `locales`, and `entry` becomes optional, for a catalog-only plugin |
| DTOs | `FrontendPluginDto` gains the locales; `PluginSettingsDto` and `CardFieldContributorDto` gain the plugin's id |
| Backend SDK | nothing new: `Invalid(ApiError)` came with 3.1 |

**Order of release.** The host's load-time gate refuses a plugin built against a newer minor than
the host has, so core ships 3.2 first. A 3.2 host still loads plugins built against 3.0 and 3.1:
they just stay in English. Then the 3.2 packages are published, this repository moves to them
(`AgilePlannerSdkVersion`, and the `@agileplanner/plugin-sdk` range), and every plugin's
`PluginVersion` goes up, because every plugin changes.

---

## 4. Guards in this repository

Core's guards stop at core's own source. This repository gets the same ones, run by the same
`npm test` and `dotnet test` that already run here:

| Guard | Fails when |
| --- | --- |
| Untranslated text (core's `findText`, over every plugin's `web/src`) | a literal string is shown to a reader. `i18n-exempt:` with a reason marks the rest, such as Jenkinsfile snippets |
| Catalogs, per plugin | a key is never used, a plural lacks either English form, or a tag is named after an element HTML keeps empty |
| Declared labels, per plugin | a settings or card field the backend declares has no label (or help, placeholder, option) in the catalog |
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
| 0 | Publish contract 3.1 to the feed and build this repository against it. Prerequisite for the coded refusals. | core and this repo |
| 1 | The mechanism: the SDK additions in section 3, the host loading and pseudoizing plugin catalogs, catalog-only manifests, the plugin prefix in `apiErrorMessage`, and the host showing plugin labels from their keys. Contract 3.2, proven on a test plugin inside core's tests. | core |
| 2 | Wiki.js first, as the proof: the smallest frontend (17 strings, 3 refusals), its settings labels, and every guard in section 4. | this repo |
| 3 | The rest, one commit per plugin: Gitea, Planning poker, Triage (card fields only), then Jenkins, the largest, as two commits (its pages, then the runner's messages). One PR, the way core's phase 4 finished. | this repo |
| 4 | The template: every new plugin starts with a catalog, `usePluginText`, and the guards. | `AgilePlanner.Plugin.Template` |
| 5 | Optional: the catalog's name, summary and permission reasons in other languages (section 2.5). | this repo |

Phases 2 and 3 fix the problems in section 1.5 as they go, in the files they are already changing.

Each phase is deployed to the dev cluster, and checked there with the pseudo-locale on.

---

## 6. Out of scope

- A second locale. There is still none.
- The user's data and what tools report: repository and branch names, Jenkins job output, wiki page
  titles. They are not interface text.
- Model-binding errors and log lines, as in core.

---

## 7. Questions

1. **Is the manifest's id right for the namespace?** Recommended over the package id
   (`AgilePlanner.Plugins.Gitea`), because it is short, has no dots to clash with keys, and is
   already what the host scopes a plugin by. The catch is that Triage needs a manifest it does not
   have today (section 2.1).
2. **Should a backend-only plugin ship its catalog in `web/`, or inside its assembly?** Recommended:
   `web/`, so every plugin ships its catalog one way and the host serves it with the endpoint it
   already has. Inside the assembly would spare Triage a `web/` folder, at the price of a second
   way to do it.
3. **How much of `Trans` should `PluginTrans` copy?** Recommended: the same component, under our own
   name, so that the rules core learned (children rather than values, no void tag names) hold for
   plugins without a second set of rules.

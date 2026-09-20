<!-- Kept beside the plugin so it moves with it. The repository README covers what all
     plugins share: how they are built, packed and published. -->

# Triage plugin

Bug triage fields on work items, and an automatic triage deadline on new bugs.

Also the **reference example** for extending a work item without touching the core schema. It is
the smallest plugin here on purpose.

## What it adds

- **Fields on every work item** - severity, triage outcome and notes - rendered by the core card
  editor from their declarations alone (`ICardFieldContributor`).
- **A triage deadline** stamped on newly created bugs, two business days out, weekends skipped
  (`ICardLifecycleHook`).

Values live in `Card.PluginState` under the `triage` key, namespaced so they cannot collide with
another plugin's data, and filtered against the declared fields so a request cannot store arbitrary
keys.

## What it needs

| | |
|---|---|
| Capabilities | **None** |
| Settings | None |
| Companion container | None |
| Database | None |
| Frontend | **None** |

Two of those are the point. There is no frontend bundle: the host renders whatever a contributor
declares, so a plugin only needs its own UI when it wants something the generic renderer cannot
express. And extending a card needs no capability at all - the host hands the hook a snapshot and
stores what it returns - so installing this asks the administrator for nothing. That is the floor of
the consent model, and a test asserts it stays true.

## Worth knowing before writing a hook

`CardSnapshot` carries core fields only, not plugin state, so a hook cannot read what its own
contributor stored. The deadline is a flat window rather than one derived from the chosen severity
for exactly that reason.

<!-- Kept beside the plugin so it moves with it. The repository README covers what all
     plugins share: how they are built, packed and published. -->

# Mattermost plugin

Connects AgilePlanner to a Mattermost server so project members can be reached from the people they
are already assigned to.

## What it adds

- **Member contact lookups.** Resolves an AgilePlanner user to their Mattermost identity, surfacing
  a way to message them from the project's team view.
- **A resource provider (`mattermost`)** for channels and messages.

## What it needs

| | |
|---|---|
| Capabilities | None |
| Companion container | Yes, with a service account created by its bootstrap script |
| Database | None |
| Frontend | None - it contributes through core's existing surfaces rather than its own pages |

It authenticates as a local service account rather than as the calling user, which is why that
account's password is a deployment parameter rather than a per-user setting.

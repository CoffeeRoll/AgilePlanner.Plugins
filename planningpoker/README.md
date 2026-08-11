<!-- Kept beside the plugin so it moves with it. The repository README covers what all
     plugins share: how they are built, packed and published. -->

# Planning Poker plugin

Team estimation, without leaving the backlog.

## What it adds

- **Its own page** ("Poker" in the project nav) where a team estimates work items together.
- **Sessions and voting** - a facilitator runs a session over a set of items, participants vote,
  votes are revealed together, and the agreed estimate is written back to the work item as story
  points.
- **A backlog view** of the items queued for estimation.

## What it needs

| | |
|---|---|
| Capabilities | `WorkItemsRead`, `WorkItemsWrite` - shows the item being estimated and writes the agreed points to it |
| Settings | None |
| Companion container | None - it needs no external service |
| Database | Yes - sessions and votes, under its own migrations |
| Frontend | Yes |

The clearest example of a plugin that is a **feature** rather than an integration: no external
system, its own schema, its own page.

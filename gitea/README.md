<!-- Kept beside the plugin so it moves with it. The repository README covers what all
     plugins share: how they are built, packed and published. -->

# Gitea plugin

Connects AgilePlanner to a Gitea server so repositories, branches and commits become first-class
references on work items.

## What it adds

- **A resource provider (`gitea`)** that recognises pasted Gitea URLs, resolves them into
  repositories and branches, and keeps their titles and status fresh.
- **Branch creation from a task.** The card editor gains "Repository" and "Branch from" controls:
  pick a repo and a base branch, and the plugin creates the branch and links it back to the task it
  came from, so the reference exists without anyone copying a URL.

## What it needs

| | |
|---|---|
| Capability | `GraphWrite` - to link the branch it created back to the task |
| Settings | `baseUrl`, `publicUrl`, `cloneUrlBase`, `token`, `username`, `password`, `defaultOrg` |
| Companion container | Yes - `DockerFile`, with Keycloak SSO wired by `oidc-setup.sh` |
| Database | None |
| Frontend | Yes |

`publicUrl` is separate from `baseUrl` because the API reaches Gitea inside the container network
while a browser reaches it on the host, and pasted links have to match either.

<!-- Kept beside the plugin so it moves with it. The repository README covers what all
     plugins share: how they are built, packed and published. -->

# Jenkins plugin

CI for AgilePlanner. The largest first-party plugin: it owns the **entire Pipelines feature**, not
just the connection to Jenkins.

## What it adds

- **The Pipelines section** - its own nav entry, a browse page, and an editor with a visual stage
  builder backed by a real Jenkinsfile model (`jenkinsfile.ts`), so one pipeline can be edited
  visually or as code.
- **A stage library** of reusable stage templates.
- **Running.** `ProvisionAndRunAsync` gives each pipeline its own Jenkins job, creating it on first
  run and syncing the edited definition onto it, so a pipeline is runnable before anyone configures
  anything in Jenkins.
- **Live run visibility** - per-stage status, duration and logs on a runs page, read through the
  Workflow API so the Jenkins UI is optional. See `Specs/PipelineEditor.md` in core.
- **A resource provider** for Jenkins jobs, so a job is a reference like any other.

Pipelines live here rather than in core deliberately: a pipeline with no CI system to run it is an
editor for a file nobody executes. Disabling this plugin removes the feature rather than leaving it
present and inert.

## What it needs

| | |
|---|---|
| Capabilities | `GraphRead`, `GraphWrite` |
| Settings | `baseUrl`, `publicUrl`, `token`, `username`, `password` |
| Companion container | Yes, plus an `oauth2-proxy` gateway - Jenkins has no local admin, sign-in is Keycloak SSO only |
| Database | Yes - its own schema, under `Pipelines/Migrations` |
| Frontend | Yes |

Needs the `pipeline-stage-view` Jenkins plugin (see `plugins.txt`) for per-stage detail. Without it
the run view degrades to build-level status rather than failing.

<!-- Kept beside the plugin so it moves with it. The repository README covers what all
     plugins share: how they are built, packed and published. -->

# Wiki.js plugin

Connects AgilePlanner to a Wiki.js instance so documentation pages are references on work items,
and readable without leaving the app.

## What it adds

- **A resource provider** for wiki pages that resolves pasted links and fetches the page's live
  markdown, so a linked page renders inline rather than only linking out.
- **"Edit on Wiki.js" page provisioning.** From a requirement, the plugin creates the wiki page if
  it does not exist yet and links it back, so writing documentation does not start with creating an
  empty page by hand.
- **A wiki view mode** control on the requirement editor.

## What it needs

| | |
|---|---|
| Capabilities | `GraphRead`, `GraphWrite` - checks the requirement exists, then links its page back |
| Settings | `baseUrl`, `publicUrl`, `token`, `username`, `password` |
| Companion container | Yes, with first-run setup automated (`setup.sh`, `oidc-setup.sh`) |
| Database | None |
| Frontend | Yes |

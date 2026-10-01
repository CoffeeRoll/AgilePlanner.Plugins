import { useState } from "react";
import {
  Box,
  Button,
  IconButton,
  Link as MuiLink,
  Paper,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from "@mui/material";
import MenuBookIcon from "@mui/icons-material/MenuBook";
import SyncIcon from "@mui/icons-material/Sync";
import {
  MarkdownView,
  useGetEntityResourcesQuery,
  useGetProjectQuery,
  useGetResourceContentQuery,
  useGetResourceProvidersQuery,
  useRefreshResourceMutation,
} from "@agileplanner/plugin-sdk";
import { usePublishRequirementWikiMutation } from "./endpoints";
import type { FrontendPluginFactory, RequirementSlotContext } from "@agileplanner/plugin-sdk";

/** The requirement's linked wiki-page reference, if any. */
function useWikiRef(requirementId: number) {
  const { data: references = [] } = useGetEntityResourcesQuery({ subject: "requirements", id: requirementId });
  return references.find((r) => r.resource.provider === "wikijs");
}

/**
 * "Edit on Wiki.js": the server ensures the page exists - created under the project's root
 * node and seeded with the requirement's markdown - links it, and returns the edit URL.
 * Hidden entirely when no wiki provider advertises a public base URL.
 */
function EditOnWikiAction({ requirement }: RequirementSlotContext) {
  const { data: providers = [] } = useGetResourceProvidersQuery(requirement.projectId);
  const { data: project } = useGetProjectQuery(requirement.projectId);
  const wikiRef = useWikiRef(requirement.id);
  const [publishWiki, { isLoading: publishing }] = usePublishRequirementWikiMutation();
  const [error, setError] = useState<string | null>(null);

  if (!providers.find((p) => p.key === "wikijs")?.publicBaseUrl) {
    return null;
  }

  const editOnWiki = () => {
    // Pre-open the tab synchronously (popup blockers demand a direct user gesture), then
    // navigate it once the server has ensured + seeded the page.
    setError(null);
    const wikiTab = window.open("", "_blank");
    publishWiki({
      projectId: requirement.projectId,
      requirementRef: requirement.refCode,
      projectKey: project?.key ?? "",
      title: requirement.title,
      markdown: requirement.body,
    })
      .unwrap()
      .then((page) => {
        if (wikiTab) wikiTab.location.href = page.editUrl;
      })
      .catch((e: unknown) => {
        wikiTab?.close();
        const data = (e as { data?: unknown })?.data;
        setError(typeof data === "string" ? data : "The wiki couldn't be reached.");
      });
  };

  return (
    <Stack direction="row" spacing={1} sx={{
      alignItems: "center"
    }}>
      {error && (
        <Typography variant="caption" color="error">
          {error}
        </Typography>
      )}
      <Tooltip
        title={
          wikiRef
            ? "Open this requirement's wiki page in the Wiki.js editor"
            : "Create this page in Wiki.js from the requirement's markdown, link it, and open the editor"
        }
      >
        <Button size="small" variant="outlined" startIcon={<MenuBookIcon />} disabled={publishing} onClick={editOnWiki}>
          {publishing ? "Opening..." : "Edit on Wiki.js"}
        </Button>
      </Tooltip>
    </Stack>
  );
}

/**
 * The linked wiki page, either as our re-rendered markdown ("Rendered") or the actual Wiki.js
 * page in an iframe ("Page"). Rendered mode re-renders the markdown with our own renderer, which
 * supports fewer features than Wiki.js - so its content can be very wide (big tables, diagrams);
 * it's kept inside a horizontal-scroll box so it never pushes past the window. Page mode embeds
 * the real page, so nothing is re-rendered.
 */
function WikiPageView({ requirement }: RequirementSlotContext) {
  const wikiRef = useWikiRef(requirement.id);
  const [refresh] = useRefreshResourceMutation();
  const [view, setView] = useState<"rendered" | "embed">("rendered");
  const pageUrl = wikiRef?.resource.url ?? null;
  // Only fetch the markdown when we're actually rendering it ourselves.
  const { data: content, isFetching } = useGetResourceContentQuery(wikiRef?.resource.id ?? 0, {
    skip: !wikiRef || view !== "rendered",
  });

  return (
    <Paper variant="outlined" sx={{ p: 2, minHeight: 160, bgcolor: "action.hover", maxWidth: "100%", overflow: "hidden" }}>
      <Stack
        direction="row"
        sx={{
          justifyContent: "space-between",
          alignItems: "center",
          mb: 1,
          flexWrap: "wrap",
          gap: 1
        }}>
        <Typography variant="caption" sx={{
          color: "text.secondary"
        }}>
          Live from Wiki.js
          {view === "rendered" && content?.updatedAt ? ` | updated ${new Date(content.updatedAt).toLocaleString()}` : ""}
        </Typography>
        <Stack direction="row" spacing={1} sx={{
          alignItems: "center"
        }}>
          <ToggleButtonGroup
            size="small"
            exclusive
            value={view}
            onChange={(_, v: "rendered" | "embed" | null) => {
              if (v) setView(v);
            }}
            aria-label="Wiki view mode"
          >
            <ToggleButton value="rendered" sx={{ px: 1.25, py: 0.25, textTransform: "none" }}>
              Rendered
            </ToggleButton>
            <ToggleButton value="embed" disabled={!pageUrl} sx={{ px: 1.25, py: 0.25, textTransform: "none" }}>
              Page
            </ToggleButton>
          </ToggleButtonGroup>
          {wikiRef && (
            <Tooltip title="Re-sync the cached page title">
              <IconButton size="small" onClick={() => void refresh(wikiRef.resource.id)}>
                <SyncIcon fontSize="inherit" />
              </IconButton>
            </Tooltip>
          )}
          {pageUrl && (
            <MuiLink href={pageUrl} target="_blank" rel="noopener noreferrer" variant="caption">
              Open on wiki
            </MuiLink>
          )}
        </Stack>
      </Stack>

      {view === "embed" ? (
        pageUrl ? (
          <Box
            component="iframe"
            src={pageUrl}
            title="Wiki.js page"
            sx={{ width: "100%", height: "70vh", minHeight: 360, border: 0, borderRadius: 1, bgcolor: "background.paper" }}
          />
        ) : (
          <Typography variant="body2" sx={{
            color: "text.secondary"
          }}>
            This page has no wiki URL to embed.
          </Typography>
        )
      ) : isFetching ? (
        <Typography variant="body2" sx={{
          color: "text.secondary"
        }}>
          Loading wiki page...
        </Typography>
      ) : content ? (
        // Wide wiki content (tables, diagrams) scrolls inside this box instead of widening the page.
        <Box sx={{ overflowX: "auto", maxWidth: "100%" }}>
          <MarkdownView>{content.body}</MarkdownView>
        </Box>
      ) : (
        <Typography variant="body2" sx={{
          color: "text.secondary"
        }}>
          The wiki page couldn't be loaded - is the wiki running?
        </Typography>
      )}
    </Paper>
  );
}

const wikijsPlugin: FrontendPluginFactory = () => ({
  key: "wikijs",
  chipColor: "info",
  RequirementAction: EditOnWikiAction,
  requirementTab: {
    id: "wiki",
    label: "Wiki page",
    usePresence: ({ requirement }) => {
      // Requires both a linked page AND the backend plugin being enabled for this
      // project (a disabled wikijs plugin disappears from the providers list).
      const { data: providers = [] } = useGetResourceProvidersQuery(requirement.projectId);
      const wikiRef = useWikiRef(requirement.id);
      const available = Boolean(wikiRef) && providers.some((p) => p.key === "wikijs");
      return { show: available, preferred: available };
    },
    View: WikiPageView,
  },
});

export default wikijsPlugin;

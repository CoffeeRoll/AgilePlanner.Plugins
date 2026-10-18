import { Link as RouterLink, useParams } from "react-router-dom";
import { Box, Breadcrumbs, Link, Stack, Typography } from "@mui/material";
import { useGetPipelinesQuery } from "./endpoints";
import { useTranslation } from "@agileplanner/plugin-sdk";
import { PipelineRunView } from "./PipelineRunView";

/**
 * A pipeline's runs, on a page of their own.
 *
 * Split out of the editor rather than living beneath it. Editing a definition and watching a
 * build are different tasks with different rhythms: one is deliberate and infrequent, the other
 * is a thing you leave open and glance at. Sharing a page meant the run view competed for space
 * with the stage editor and kept a poll running behind work that had nothing to do with it.
 *
 * The editor links here, and this links back, so the pair reads as two views of one pipeline
 * rather than a page with a widget stapled on.
 */
export default function PipelineRunsPage() {
  // Same as the other pipeline pages: the project comes from the route the host mounts
  // these under, not from an SDK hook.
  const projectId = Number(useParams().projectId);
  const pipelineId = Number(useParams().pipelineId);
  const { t } = useTranslation();
  const { data: pipelines = [], isLoading } = useGetPipelinesQuery(projectId);
  const pipeline = pipelines.find((p) => p.id === pipelineId) ?? null;

  return (
    // No padding of its own: every page here sits inside the host's layout, which already pads
    // (AppLayout's `p: 3`). The sibling pipeline pages are bare `<Box>` for the same reason, and
    // this one was doubling it.
    <Box>
      <Breadcrumbs sx={{ mb: 1 }}>
        <Link component={RouterLink} to={`/projects/${projectId}/pipelines`} underline="hover">
          {t("list.title")}
        </Link>
        {pipeline && (
          <Link
            component={RouterLink}
            to={`/projects/${projectId}/pipelines/${pipelineId}`}
            underline="hover"
          >
            {pipeline.name}
          </Link>
        )}
        <Typography sx={{
          color: "text.primary"
        }}>{t("runsPage.runs")}</Typography>
      </Breadcrumbs>

      {/* Matches the other pipeline pages: an h4 title with a caption under it. */}
      <Typography variant="h4">
        {pipeline ? `${pipeline.refCode} ${pipeline.name}` : isLoading ? t("common.loading") : t("runsPage.notFound")}
      </Typography>
      <Typography variant="caption" sx={{ color: "text.secondary" }}>
        {t("runsPage.caption")}
      </Typography>

      <Box sx={{ mt: 2 }}>{pipeline && <PipelineRunView pipeline={pipeline} />}</Box>
    </Box>
  );
}

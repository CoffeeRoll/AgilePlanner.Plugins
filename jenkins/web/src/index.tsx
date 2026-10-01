import { lazy, useState } from "react";
import { Button, Link as MuiLink, Snackbar, Tooltip } from "@mui/material";
import PlayArrowIcon from "@mui/icons-material/PlayArrow";
import RocketLaunchIcon from "@mui/icons-material/RocketLaunch";
import {
  useGetEntityResourcesQuery,
  useGetResourceProvidersQuery,
} from "@agileplanner/plugin-sdk";
import { useRunPipelineMutation } from "./endpoints";
import type { FrontendPluginFactory } from "@agileplanner/plugin-sdk";
import type { PipelineRunResultDto } from "./pipelineTypes";
import { PIPELINE_ACTION, type PipelineActionContext } from "./slots";

/**
 * "Run" on a pipeline: triggers the Jenkins job linked in the pipeline's references. Enabled
 * once a jenkins job reference exists; hidden when the Jenkins plugin is off for the project.
 */
function RunPipelineAction({ pipeline, canEdit }: PipelineActionContext) {
  const { data: providers = [] } = useGetResourceProvidersQuery(pipeline.projectId);
  const { data: references = [] } = useGetEntityResourcesQuery({ subject: "pipelines", id: pipeline.id });
  const [runPipeline, { isLoading: running }] = useRunPipelineMutation();
  const [result, setResult] = useState<PipelineRunResultDto | null>(null);

  if (!canEdit || !providers.some((p) => p.key === "jenkins")) {
    return null;
  }

  const job = references.find((r) => r.resource.provider === "jenkins" && r.resource.kind === "job");

  const run = () => {
    runPipeline(pipeline.id)
      .unwrap()
      .then(setResult)
      .catch((e: unknown) => {
        const data = (e as { data?: unknown })?.data;
        setResult({ started: false, message: typeof data === "string" ? data : "The run couldn't be triggered." });
      });
  };

  return (
    <>
      {/* Not gated on a linked job. ProvisionAndRunAsync creates the pipeline's own Jenkins job
          if it is missing, syncs the definition onto it, then triggers it - so "no job yet" is
          the first-run case, not an error. This button disagreed with the one on the pipeline
          list, which has allowed it all along; the list was right. */}
      <Tooltip title={job
        ? `Trigger ${job.resource.title} on Jenkins`
        : "Runs on its own Jenkins job - created on first run"}>
        <span>
          <Button
            size="small"
            variant="outlined"
            color="success"
            startIcon={<PlayArrowIcon />}
            disabled={running}
            onClick={run}
          >
            {running ? "Starting..." : "Run"}
          </Button>
        </span>
      </Tooltip>

      <Snackbar
        open={result != null}
        autoHideDuration={6000}
        onClose={() => setResult(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
        message={
          result && (
            <span>
              {result.message ?? (result.started ? "Build queued." : "The run couldn't be triggered.")}
              {result.url && (
                <>
                  {" - "}
                  <MuiLink href={result.url} target="_blank" rel="noopener" color="inherit" underline="always">
                    open Jenkins
                  </MuiLink>
                </>
              )}
            </span>
          )
        }
      />
    </>
  );
}

/** Decorates references resolved by the backend Jenkins provider plugin, and contributes the
 * "Run" action that triggers a pipeline's linked Jenkins job. */
/**
 * The Jenkins plugin owns CI: the "Run" action on a pipeline, and the pipelines feature
 * itself - its nav entry, its two pages, and the Jenkinsfile model behind the visual editor.
 *
 * Pipelines live here rather than in core because a pipeline without a CI system to run it is
 * an editor for a file nobody executes. The backend made the same call when the Pipelines
 * plugin was merged into this one; the frontend just took longer to follow. The practical
 * consequence is intended: with this plugin disabled, the Pipelines menu entry and pages are
 * gone rather than present and inert.
 */
const jenkinsPlugin: FrontendPluginFactory = () => ({
  key: "jenkins",
  chipColor: "warning",
  // Contributed to this plugin's OWN slot, exactly as another plugin would. The editor renders
  // whatever it finds there, so its own Run button is not a special case.
  slots: [{ slot: PIPELINE_ACTION, Component: RunPipelineAction, order: 10 }],
  navItems: [
    {
      label: "Pipelines",
      icon: <RocketLaunchIcon fontSize="small" />,
      path: "/pipelines",
      // Between Test plans (90) and Archive (110) - where Pipelines sits in the menu order.
      order: 100,
    },
  ],
  // Both pages are lazy: the Jenkinsfile parser, the visual editor and the stage library are
  // a substantial chunk that only a project using CI ever loads.
  routes: [
    { path: "/pipelines", Component: lazy(() => import("./PipelinesPage")) },
    { path: "/pipelines/:pipelineId", Component: lazy(() => import("./PipelineEditorPage")) },
    { path: "/pipelines/:pipelineId/runs", Component: lazy(() => import("./PipelineRunsPage")) },
  ],
});

export default jenkinsPlugin;

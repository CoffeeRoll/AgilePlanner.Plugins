import { useState } from "react";
import { Link as RouterLink, useNavigate, useParams } from "react-router-dom";
import { Alert, Box, Button, Link, Stack, Typography } from "@mui/material";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import TimelineIcon from "@mui/icons-material/Timeline";
import {
  apiErrorMessage,
  useGetProjectQuery,
  useTranslation,
} from "@agileplanner/plugin-sdk";
import { useDeletePipelineMutation, useGetPipelinesQuery, useUpdatePipelineMutation } from "./endpoints";
import {
  canEditProject,
} from "@agileplanner/plugin-sdk";
import PipelineEditor from "./PipelineEditor";

/** One pipeline on its own route - the editor (read-only for observers). Reached from the Browse
 * page (a card / Edit) and after creating a pipeline. */
export default function PipelineEditorPage() {
  const projectId = Number(useParams().projectId);
  const pipelineId = Number(useParams().pipelineId);
  const navigate = useNavigate();
  const { t } = useTranslation();

  const { data: project } = useGetProjectQuery(projectId);
  const { data: pipelines = [], isLoading } = useGetPipelinesQuery(projectId, { skip: !projectId });
  const pipeline = pipelines.find((p) => p.id === pipelineId) ?? null;

  const [updatePipeline, { isLoading: saving }] = useUpdatePipelineMutation();
  const [deletePipeline] = useDeletePipelineMutation();

  const [error, setError] = useState<string | null>(null);
  const fail = (e: unknown) => setError(apiErrorMessage(e));
  const canEdit = canEditProject(project);
  const back = () => navigate(`/projects/${projectId}/pipelines`);

  if (!project) return (
    <Typography sx={{
      color: "text.secondary"
    }}>{t("common.loading")}</Typography>
  );

  return (
    <Box>
      <Stack direction="row" spacing={1} sx={{ alignItems: "center", mb: 1 }}>
        <Button size="small" startIcon={<ArrowBackIcon />} onClick={back}>
          {t("list.title")}
        </Button>
        <Box sx={{ flex: 1 }} />
        {/* Up here as well as at the bottom: the run view is the thing people come back for, and
            a text link below a full-height editor is not a way in. */}
        {pipeline && (
          <Button
            size="small"
            variant="outlined"
            startIcon={<TimelineIcon />}
            component={RouterLink}
            to="runs"
          >
            {t("common.viewRuns")}
          </Button>
        )}
      </Stack>

      {error && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>
          {error}
        </Alert>
      )}

      {isLoading || !pipeline ? (
        <Typography sx={{
          color: "text.secondary"
        }}>{isLoading ? t("common.loading") : t("editorPage.notFound")}</Typography>
      ) : (
        <PipelineEditor
          pipeline={pipeline}
          canEdit={canEdit}
          saving={saving}
          onSave={(name, definition) =>
            updatePipeline({ id: pipeline.id, body: { name, definition } })
              .unwrap()
              .then(() => undefined)
              .catch(fail)
          }
          onDelete={() => {
            deletePipeline(pipeline.id).unwrap().then(back).catch(fail);
          }}
        />
      )}
      {/* Runs live on their own page: watching a build and editing a definition are different
          tasks, and keeping a poll alive under the editor served neither. */}
      {pipeline && (
        <Box sx={{ mt: 2 }}>
          <Link component={RouterLink} to={`runs`} underline="hover">
            {t("common.viewRuns")}
          </Link>
        </Box>
      )}
    </Box>
  );
}

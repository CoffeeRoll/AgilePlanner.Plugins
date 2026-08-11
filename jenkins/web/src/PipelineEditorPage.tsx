import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Alert, Box, Button, Typography } from "@mui/material";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import {
  useGetProjectQuery,
} from "@agileplanner/plugin-sdk";
import { useDeletePipelineMutation, useGetPipelinesQuery, useUpdatePipelineMutation } from "./endpoints";
import {
  canEditProject,
} from "@agileplanner/plugin-sdk";
import PipelineEditor from "./PipelineEditor";
import { RunStageStrip } from "./RunStageStrip";

/** One pipeline on its own route - the editor (read-only for observers). Reached from the Browse
 * page (a card / Edit) and after creating a pipeline. */
export default function PipelineEditorPage() {
  const projectId = Number(useParams().projectId);
  const pipelineId = Number(useParams().pipelineId);
  const navigate = useNavigate();

  const { data: project } = useGetProjectQuery(projectId);
  const { data: pipelines = [], isLoading } = useGetPipelinesQuery(projectId, { skip: !projectId });
  const pipeline = pipelines.find((p) => p.id === pipelineId) ?? null;

  const [updatePipeline, { isLoading: saving }] = useUpdatePipelineMutation();
  const [deletePipeline] = useDeletePipelineMutation();

  const [error, setError] = useState<string | null>(null);
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : "Something went wrong.");
  const canEdit = canEditProject(project);
  const back = () => navigate(`/projects/${projectId}/pipelines`);

  if (!project) return <Typography color="text.secondary">Loading…</Typography>;

  return (
    <Box>
      <Button size="small" startIcon={<ArrowBackIcon />} onClick={back} sx={{ mb: 1 }}>
        Pipelines
      </Button>

      {error && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>
          {error}
        </Alert>
      )}

      {isLoading || !pipeline ? (
        <Typography color="text.secondary">{isLoading ? "Loading…" : "Pipeline not found."}</Typography>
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
      {/* Beneath the editor, so the stages you are watching sit under the stages you edited.
          Additive: it renders nothing intrusive when there is no CI, and never blocks the
          editor above when CI is slow or down. */}
      {pipeline && <RunStageStrip pipelineId={pipeline.id} />}
    </Box>
  );
}

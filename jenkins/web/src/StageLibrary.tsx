import { useEffect, useMemo, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Menu,
  MenuItem,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import { useCreateStageTemplateMutation, useDeleteStageTemplateMutation, useGetStageTemplatesQuery, useUpdateStageTemplateMutation } from "./endpoints";
import type { StageTemplateDto } from "@agileplanner/plugin-sdk";
import { parseStepsJson, type PipelineStep } from "./jenkinsfile";
import PipelineStepsEditor from "./PipelineStepsEditor";

const usedBy = (n: number) => (n > 0 ? `${n} pipeline${n === 1 ? "" : "s"}` : "unused");

/**
 * The project's reusable pipeline-stage library: browse, create, edit, duplicate, and delete the
 * shared stages (ST-n) that pipelines reference via the "// shared: ST-n" Jenkinsfile marker.
 * The link is a copy-with-back-link (not live), so "Used by" is informational and deletion is
 * safe - linked pipelines keep their steps and just show the stage as changed.
 */
export default function StageLibrary({ projectId, canEdit }: { projectId: number; canEdit: boolean }) {
  const { data: stages = [], isLoading } = useGetStageTemplatesQuery(projectId);
  const [createStage] = useCreateStageTemplateMutation();
  const [deleteStage] = useDeleteStageTemplateMutation();

  const [error, setError] = useState<string | null>(null);
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : "Something went wrong.");

  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<{ stage?: StageTemplateDto } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<StageTemplateDto | null>(null);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...stages]
      .filter((s) => !q || `${s.refCode} ${s.name}`.toLowerCase().includes(q))
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  }, [stages, search]);

  const duplicate = (s: StageTemplateDto) => {
    createStage({ projectId, name: `${s.name} (copy)`, stepsJson: s.stepsJson })
      .unwrap()
      .catch(fail);
  };

  const doDelete = () => {
    if (!confirmDelete) return;
    deleteStage(confirmDelete.id)
      .unwrap()
      .then(() => setConfirmDelete(null))
      .catch(fail);
  };

  return (
    <Box>
      {canEdit && (
        <Stack
          direction="row"
          sx={{
            justifyContent: "flex-end",
            mb: 1.5
          }}>
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing({})}>
            New stage
          </Button>
        </Stack>
      )}

      {error && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>
          {error}
        </Alert>
      )}

      {isLoading ? (
        <Typography sx={{
          color: "text.secondary"
        }}>Loading…</Typography>
      ) : stages.length === 0 ? (
        <Paper variant="outlined" sx={{ p: 3, textAlign: "center" }}>
          <Typography sx={{
            color: "text.secondary"
          }}>
            No reusable stages yet.{canEdit ? " Create one, or save a stage from a pipeline's visual editor." : ""}
          </Typography>
        </Paper>
      ) : (
        <>
          <TextField
            size="small"
            placeholder="Search stages…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            sx={{ minWidth: 220, mb: 1.5 }}
          />
          <Paper variant="outlined" sx={{ overflowX: "auto" }}>
            <Table size="small" sx={{ minWidth: 680 }}>
              <TableHead>
                <TableRow>
                  <TableCell>Ref</TableCell>
                  <TableCell>Name</TableCell>
                  <TableCell align="right">Steps</TableCell>
                  <TableCell>Used by</TableCell>
                  <TableCell>Updated</TableCell>
                  <TableCell>Created by</TableCell>
                  {canEdit && <TableCell />}
                </TableRow>
              </TableHead>
              <TableBody>
                {shown.map((s) => (
                  <StageRow
                    key={s.id}
                    stage={s}
                    canEdit={canEdit}
                    onOpen={() => setEditing({ stage: s })}
                    onDuplicate={() => duplicate(s)}
                    onDelete={() => setConfirmDelete(s)}
                  />
                ))}
              </TableBody>
            </Table>
          </Paper>
        </>
      )}

      <StageEditorDialog
        key={editing?.stage?.id ?? "new"}
        open={editing != null}
        stage={editing?.stage}
        projectId={projectId}
        canEdit={canEdit}
        onClose={() => setEditing(null)}
        onError={fail}
      />

      <Dialog open={confirmDelete != null} onClose={() => setConfirmDelete(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Delete stage?</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            {confirmDelete?.refCode} “{confirmDelete?.name}” will be removed from the library.
            {confirmDelete && confirmDelete.usedByPipelineCount > 0
              ? ` ${usedBy(confirmDelete.usedByPipelineCount)} keep their copy of the steps, but lose the link.`
              : ""}
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmDelete(null)}>Cancel</Button>
          <Button color="error" variant="contained" onClick={doDelete}>
            Delete
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

function StageRow({
  stage,
  canEdit,
  onOpen,
  onDuplicate,
  onDelete,
}: {
  stage: StageTemplateDto;
  canEdit: boolean;
  onOpen: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const closeMenu = () => setMenuAnchor(null);
  const count = parseStepsJson(stage.stepsJson).length;

  return (
    <TableRow hover sx={{ cursor: "pointer" }} onClick={onOpen}>
      <TableCell sx={{ whiteSpace: "nowrap" }}>
        <Chip size="small" variant="outlined" color="secondary" label={stage.refCode} />
      </TableCell>
      <TableCell>{stage.name}</TableCell>
      <TableCell align="right">{count}</TableCell>
      <TableCell sx={{ whiteSpace: "nowrap" }}>
        <Typography variant="body2" color={stage.usedByPipelineCount > 0 ? "text.primary" : "text.secondary"}>
          {usedBy(stage.usedByPipelineCount)}
        </Typography>
      </TableCell>
      <TableCell sx={{ whiteSpace: "nowrap" }}>{new Date(stage.updatedAt).toLocaleDateString()}</TableCell>
      <TableCell>{stage.createdByName}</TableCell>
      {canEdit && (
        <TableCell align="right" onClick={(e) => e.stopPropagation()}>
          <IconButton size="small" aria-label="More actions" onClick={(e) => setMenuAnchor(e.currentTarget)}>
            <MoreVertIcon fontSize="small" />
          </IconButton>
          <Menu anchorEl={menuAnchor} open={Boolean(menuAnchor)} onClose={closeMenu}>
            <MenuItem
              onClick={() => {
                closeMenu();
                onOpen();
              }}
            >
              Edit
            </MenuItem>
            <MenuItem
              onClick={() => {
                closeMenu();
                onDuplicate();
              }}
            >
              Duplicate
            </MenuItem>
            <MenuItem
              onClick={() => {
                closeMenu();
                onDelete();
              }}
              sx={{ color: "error.main" }}
            >
              Delete
            </MenuItem>
          </Menu>
        </TableCell>
      )}
    </TableRow>
  );
}

/** Create or edit a reusable stage - its name and steps. Editing a stage that pipelines
 * reference doesn't rewrite their Jenkinsfiles (the link is a copy), so they show it as changed
 * until pulled. */
function StageEditorDialog({
  open,
  stage,
  projectId,
  canEdit,
  onClose,
  onError,
}: {
  open: boolean;
  stage?: StageTemplateDto;
  projectId: number;
  canEdit: boolean;
  onClose: () => void;
  onError: (e: unknown) => void;
}) {
  const [createStage, { isLoading: creating }] = useCreateStageTemplateMutation();
  const [updateStage, { isLoading: updating }] = useUpdateStageTemplateMutation();

  const [name, setName] = useState("");
  const [steps, setSteps] = useState<PipelineStep[]>([]);

  useEffect(() => {
    if (open) {
      setName(stage?.name ?? "");
      setSteps(stage ? parseStepsJson(stage.stepsJson) : []);
    }
  }, [open, stage]);

  const save = () => {
    const stepsJson = JSON.stringify(steps);
    const req = stage
      ? updateStage({ id: stage.id, body: { name: name.trim(), stepsJson } })
      : createStage({ projectId, name: name.trim(), stepsJson });
    req.unwrap().then(onClose).catch(onError);
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>{stage ? `Edit ${stage.refCode}` : "New stage"}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{
          mt: 0.5
        }}>
          {stage && stage.usedByPipelineCount > 0 && (
            <Alert severity="info">
              {usedBy(stage.usedByPipelineCount)} reference this stage — they'll show it as changed until pulled.
            </Alert>
          )}
          <TextField
            autoFocus
            size="small"
            label="Stage name"
            placeholder="e.g. Docker build & push"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            disabled={!canEdit}
          />
          <Box>
            <Typography variant="subtitle2" gutterBottom>
              Steps
            </Typography>
            <PipelineStepsEditor steps={steps} onChange={setSteps} canEdit={canEdit} projectId={projectId} />
          </Box>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{canEdit ? "Cancel" : "Close"}</Button>
        {canEdit && (
          <Button variant="contained" disabled={!name.trim() || creating || updating} onClick={save}>
            {stage ? "Save" : "Create stage"}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

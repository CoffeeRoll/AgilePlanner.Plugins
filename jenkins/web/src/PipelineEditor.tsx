import { useEffect, useState } from "react";
import {
  Alert,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  IconButton,
  Menu,
  MenuItem,
  Paper,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import ArrowDownwardIcon from "@mui/icons-material/ArrowDownward";
import ArrowUpwardIcon from "@mui/icons-material/ArrowUpward";
import BookmarkAddIcon from "@mui/icons-material/BookmarkAdd";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlined";
import LinkOffIcon from "@mui/icons-material/LinkOff";
import SyncIcon from "@mui/icons-material/Sync";
import UploadIcon from "@mui/icons-material/Upload";
import { useCreateStageTemplateMutation, useGetStageTemplatesQuery, useUpdateStageTemplateMutation } from "./endpoints";
import type { PipelineDto, StageTemplateDto } from "@agileplanner/plugin-sdk";
import {
  pipelineActions,
  pipelineStepPickers,
} from "@agileplanner/plugin-sdk";
import { ReferencesPanel } from "@agileplanner/plugin-sdk";
import {
  STEP_TYPES,
  generateJenkinsfile,
  parseJenkinsfile,
  parseStepsJson,
  stepsKey,
  type PipelineModel,
  type PipelineStage,
  type PipelineStep,
  type StepType,
} from "./jenkinsfile";

/**
 * The pipeline editor: CI/CD pipeline definitions (Jenkinsfiles) as first-class project
 * artifacts. Each pipeline is a reference-graph node - link it to the Jenkins job that runs
 * it, the Gitea repository it builds, and the requirements / work items it delivers; work
 * items can reference a pipeline back by typing "PL-3".
 */
export default function PipelineEditor({
  pipeline,
  canEdit,
  saving,
  onSave,
  onDelete,
}: {
  pipeline: PipelineDto;
  canEdit: boolean;
  saving: boolean;
  onSave: (name: string, definition: string) => void;
  onDelete: () => void;
}) {
  const [name, setName] = useState(pipeline.name);
  const [definition, setDefinition] = useState(pipeline.definition);

  // The project's stage library, for inserting shared stages and pushing/pulling changes.
  const { data: templates = [] } = useGetStageTemplatesQuery(pipeline.projectId);
  const [createTemplate] = useCreateStageTemplateMutation();
  const [updateTemplate] = useUpdateStageTemplateMutation();

  // Visual editing works on a structured model parsed from the Jenkinsfile; files with
  // constructs beyond the model (script blocks, parallel, ...) get code-only editing.
  const [model, setModel] = useState<PipelineModel | null>(() => parseJenkinsfile(pipeline.definition));
  const [view, setView] = useState<"visual" | "code">(model ? "visual" : "code");
  const [viewError, setViewError] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  // Server-confirmed updates (e.g. after save) re-sync the form.
  useEffect(() => {
    setName(pipeline.name);
    setDefinition(pipeline.definition);
    const parsed = parseJenkinsfile(pipeline.definition);
    setModel(parsed);
    setView((v) => (parsed ? v : "code"));
  }, [pipeline.name, pipeline.definition]);

  // The definition that would be saved right now: generated from the model in visual view,
  // the raw text in code view.
  const effectiveDefinition = view === "visual" && model ? generateJenkinsfile(model) : definition;
  const dirty = name !== pipeline.name || effectiveDefinition !== pipeline.definition;

  // Warn before a browser refresh/close would drop unsaved edits.
  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  const switchView = (v: "visual" | "code" | null) => {
    if (!v || v === view) return;
    setViewError(null);
    if (v === "code") {
      // Carry visual edits into the text.
      if (model) setDefinition(generateJenkinsfile(model));
      setView("code");
      return;
    }
    const parsed = parseJenkinsfile(definition);
    if (!parsed) {
      setViewError("This Jenkinsfile uses constructs the visual editor can't represent (script blocks, environment, parallel…). Keep editing it as code.");
      return;
    }
    setModel(parsed);
    setView("visual");
  };

  const updateModel = (updater: (m: PipelineModel) => PipelineModel) =>
    setModel((m) => (m ? updater(m) : m));

  return (
    <Paper variant="outlined" sx={{ p: 2.5 }}>
      <Stack spacing={2}>
        <Stack
          direction="row"
          spacing={1}
          sx={{
            alignItems: "center",
            flexWrap: "wrap"
          }}>
          <Chip variant="outlined" label={pipeline.refCode} />
          <TextField
            fullWidth
            size="small"
            label="Name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            disabled={!canEdit}
            sx={{ flex: 1, minWidth: 240 }}
          />
          {/* Plugin-contributed actions (e.g. jenkins' "Run"); each decides its own visibility. */}
          {pipelineActions.map(({ key, Action }) => (
            <Action key={key} pipeline={pipeline} canEdit={canEdit} />
          ))}
          <ToggleButtonGroup size="small" exclusive value={view} onChange={(_, v) => switchView(v)}>
            <ToggleButton value="visual" sx={{ px: 1.5, textTransform: "none" }}>
              Visual
            </ToggleButton>
            <ToggleButton value="code" sx={{ px: 1.5, textTransform: "none" }}>
              Code
            </ToggleButton>
          </ToggleButtonGroup>
        </Stack>

        {viewError && (
          <Alert severity="info" onClose={() => setViewError(null)}>
            {viewError}
          </Alert>
        )}

        {view === "visual" && model ? (
          <VisualPipelineEditor
            model={model}
            projectId={pipeline.projectId}
            canEdit={canEdit}
            onChange={updateModel}
            templates={templates}
            onCreateTemplate={(stageName, steps) =>
              createTemplate({ projectId: pipeline.projectId, name: stageName, stepsJson: JSON.stringify(steps) }).unwrap()
            }
            onUpdateTemplate={(id, templateName, steps) => {
              void updateTemplate({ id, body: { name: templateName, stepsJson: JSON.stringify(steps) } });
            }}
          />
        ) : (
          <TextField
            fullWidth
            multiline
            minRows={14}
            label="Jenkinsfile (declarative pipeline)"
            value={definition}
            onChange={(e) => setDefinition(e.target.value)}
            disabled={!canEdit}
            slotProps={{ input: { sx: { fontFamily: "monospace", fontSize: "0.85rem" } } }}
          />
        )}

        {canEdit && (
          <Stack direction="row" spacing={1} sx={{
            justifyContent: "space-between"
          }}>
            <Button color="error" size="small" startIcon={<DeleteOutlineIcon />} onClick={() => setConfirmingDelete(true)}>
              Delete
            </Button>
            <Button
              variant="contained"
              disabled={saving || !dirty || !name.trim()}
              onClick={() => onSave(name.trim(), effectiveDefinition)}
            >
              {saving ? "Saving…" : "Save"}
            </Button>
          </Stack>
        )}

        <Divider />
        <Typography variant="subtitle1">References</Typography>
        <Typography
          variant="caption"
          sx={{
            color: "text.secondary",
            mt: -1.5
          }}>
          Link the Jenkins job that runs this pipeline, the repository it builds, and the work it delivers.
        </Typography>
        <ReferencesPanel
          subject="pipelines"
          subjectId={pipeline.id}
          projectId={pipeline.projectId}
          readOnly={!canEdit}
        />

        <Typography variant="caption" sx={{
          color: "text.secondary"
        }}>
          Created {new Date(pipeline.createdAt).toLocaleDateString()} by {pipeline.createdByName} · Work items can
          reference this as {pipeline.refCode}.
        </Typography>
      </Stack>

      <Dialog open={confirmingDelete} onClose={() => setConfirmingDelete(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Delete pipeline?</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            {pipeline.refCode} “{name}” will be removed. The CI job it references is not affected.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmingDelete(false)}>Cancel</Button>
          <Button
            color="error"
            variant="contained"
            onClick={() => {
              setConfirmingDelete(false);
              onDelete();
            }}
          >
            Delete
          </Button>
        </DialogActions>
      </Dialog>
    </Paper>
  );
}

/** Move an array element and return a new array; no-op when out of bounds. */
function moved<T>(items: T[], from: number, to: number): T[] {
  if (to < 0 || to >= items.length) return items;
  const next = [...items];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

/**
 * Structured Jenkinsfile editing: the agent, then each stage as a card whose steps are
 * individual rows (type + argument) with add/remove/reorder - no Groovy required. The
 * canonical Jenkinsfile is generated from this model on save/view-switch.
 */
function VisualPipelineEditor({
  model,
  projectId,
  canEdit,
  onChange,
  templates,
  onCreateTemplate,
  onUpdateTemplate,
}: {
  model: PipelineModel;
  projectId: number;
  canEdit: boolean;
  onChange: (updater: (m: PipelineModel) => PipelineModel) => void;
  templates: StageTemplateDto[];
  onCreateTemplate: (name: string, steps: PipelineStep[]) => Promise<StageTemplateDto>;
  onUpdateTemplate: (id: number, name: string, steps: PipelineStep[]) => void;
}) {
  const agentChoice = model.agent === "any" || model.agent === "none" ? model.agent : "label";
  const [libraryAnchor, setLibraryAnchor] = useState<HTMLElement | null>(null);

  const setStage = (index: number, stage: PipelineStage) =>
    onChange((m) => ({ ...m, stages: m.stages.map((s, i) => (i === index ? stage : s)) }));

  /** The library stage a linked stage points at, and whether local steps diverge from it. */
  const libraryState = (stage: PipelineStage) => {
    if (!stage.templateRef) return null;
    const template = templates.find((t) => t.refCode === stage.templateRef) ?? null;
    return {
      template,
      differs: template != null && stepsKey(parseStepsJson(template.stepsJson)) !== stepsKey(stage.steps),
    };
  };

  return (
    <Stack spacing={1.5}>
      {/* Agent */}
      <Stack direction="row" spacing={1} sx={{
        alignItems: "center"
      }}>
        <TextField
          select
          size="small"
          label="Agent"
          value={agentChoice}
          onChange={(e) =>
            onChange((m) => ({ ...m, agent: e.target.value === "label" ? "linux" : e.target.value }))
          }
          disabled={!canEdit}
          sx={{ minWidth: 160 }}
        >
          <MenuItem value="any">Any agent</MenuItem>
          <MenuItem value="none">None (per stage)</MenuItem>
          <MenuItem value="label">By label…</MenuItem>
        </TextField>
        {agentChoice === "label" && (
          <TextField
            size="small"
            label="Agent label"
            value={model.agent}
            onChange={(e) => onChange((m) => ({ ...m, agent: e.target.value }))}
            disabled={!canEdit}
            sx={{ minWidth: 200 }}
          />
        )}
      </Stack>

      {/* Stages */}
      {model.stages.map((stage, si) => {
        const library = libraryState(stage);
        return (
          <Paper key={si} variant="outlined" sx={{ p: 1.5, bgcolor: "board.bucket" }}>
            <Stack spacing={1}>
              <Stack direction="row" spacing={1} sx={{
                alignItems: "center"
              }}>
                <Chip size="small" label={`Stage ${si + 1}`} />
                <TextField
                  size="small"
                  fullWidth
                  placeholder="Stage name"
                  value={stage.name}
                  onChange={(e) => setStage(si, { ...stage, name: e.target.value })}
                  disabled={!canEdit}
                />
                {library && (
                  <Tooltip
                    title={
                      !library.template
                        ? `Linked to ${stage.templateRef}, which no longer exists in the library`
                        : library.differs
                          ? `Linked to ${library.template.name} (${stage.templateRef}) — local steps differ`
                          : `Linked to ${library.template.name} (${stage.templateRef})`
                    }
                  >
                    <Chip
                      size="small"
                      variant="outlined"
                      color={!library.template ? "default" : library.differs ? "warning" : "secondary"}
                      label={stage.templateRef}
                    />
                  </Tooltip>
                )}
                {canEdit && library?.template && library.differs && (
                  <>
                    <Tooltip title="Pull the library version's steps into this stage">
                      <IconButton size="small"
                        onClick={() => setStage(si, { ...stage, steps: parseStepsJson(library.template!.stepsJson) })}>
                        <SyncIcon fontSize="inherit" />
                      </IconButton>
                    </Tooltip>
                    <Tooltip title={`Push these steps to the library — updates ${stage.templateRef} everywhere it's used`}>
                      <IconButton size="small"
                        onClick={() => onUpdateTemplate(library.template!.id, library.template!.name, stage.steps)}>
                        <UploadIcon fontSize="inherit" />
                      </IconButton>
                    </Tooltip>
                  </>
                )}
                {canEdit && library && (
                  <Tooltip title="Detach from the library (keeps the steps, drops the link)">
                    <IconButton size="small"
                      onClick={() => setStage(si, { name: stage.name, steps: stage.steps })}>
                      <LinkOffIcon fontSize="inherit" />
                    </IconButton>
                  </Tooltip>
                )}
                {canEdit && !library && (
                  <Tooltip title="Save this stage to the project's library for reuse in other pipelines">
                    <IconButton size="small"
                      onClick={() => {
                        void onCreateTemplate(stage.name, stage.steps).then((t) =>
                          setStage(si, { ...stage, templateRef: t.refCode }));
                      }}>
                      <BookmarkAddIcon fontSize="inherit" />
                    </IconButton>
                  </Tooltip>
                )}
                {canEdit && (
                  <>
                    <IconButton size="small" title="Move stage up" disabled={si === 0}
                      onClick={() => onChange((m) => ({ ...m, stages: moved(m.stages, si, si - 1) }))}>
                      <ArrowUpwardIcon fontSize="inherit" />
                    </IconButton>
                    <IconButton size="small" title="Move stage down" disabled={si === model.stages.length - 1}
                      onClick={() => onChange((m) => ({ ...m, stages: moved(m.stages, si, si + 1) }))}>
                      <ArrowDownwardIcon fontSize="inherit" />
                    </IconButton>
                    <IconButton size="small" title="Delete stage"
                      onClick={() => onChange((m) => ({ ...m, stages: m.stages.filter((_, i) => i !== si) }))}>
                      <DeleteOutlineIcon fontSize="inherit" />
                    </IconButton>
                  </>
                )}
              </Stack>

              {/* Steps */}
              <Stack spacing={0.75}>
                {stage.steps.map((step, pi) => {
                  const meta = STEP_TYPES.find((t) => t.value === step.type);
                  return (
                    <Stack key={pi} direction="row" spacing={1} sx={{
                      alignItems: "center"
                    }}>
                      <TextField
                        select
                        size="small"
                        value={step.type}
                        onChange={(e) => {
                          const type = e.target.value as StepType;
                          setStage(si, {
                            ...stage,
                            steps: stage.steps.map((s, i) =>
                              i === pi ? { type, text: type === "checkout" ? "" : s.text } : s),
                          });
                        }}
                        disabled={!canEdit}
                        sx={{ minWidth: 140 }}
                      >
                        {STEP_TYPES.map((t) => (
                          <MenuItem key={t.value} value={t.value}>
                            {t.label}
                          </MenuItem>
                        ))}
                      </TextField>
                      <TextField
                        size="small"
                        fullWidth
                        placeholder={meta?.placeholder}
                        value={step.type === "checkout" ? "checkout scm" : step.text}
                        onChange={(e) =>
                          setStage(si, {
                            ...stage,
                            steps: stage.steps.map((s, i) => (i === pi ? { ...s, text: e.target.value } : s)),
                          })
                        }
                        disabled={!canEdit || step.type === "checkout"}
                        slotProps={{ input: { sx: { fontFamily: "monospace", fontSize: "0.85rem" } } }}
                      />
                      {canEdit && (
                        <>
                          <IconButton size="small" title="Move step up" disabled={pi === 0}
                            onClick={() => setStage(si, { ...stage, steps: moved(stage.steps, pi, pi - 1) })}>
                            <ArrowUpwardIcon fontSize="inherit" />
                          </IconButton>
                          <IconButton size="small" title="Move step down" disabled={pi === stage.steps.length - 1}
                            onClick={() => setStage(si, { ...stage, steps: moved(stage.steps, pi, pi + 1) })}>
                            <ArrowDownwardIcon fontSize="inherit" />
                          </IconButton>
                          <IconButton size="small" title="Delete step"
                            onClick={() => setStage(si, { ...stage, steps: stage.steps.filter((_, i) => i !== pi) })}>
                            <DeleteOutlineIcon fontSize="inherit" />
                          </IconButton>
                        </>
                      )}
                    </Stack>
                  );
                })}
                {stage.steps.length === 0 && (
                  <Typography variant="caption" sx={{
                    color: "text.secondary"
                  }}>
                    No steps — add one below.
                  </Typography>
                )}
              </Stack>

              {canEdit && (
                <Stack direction="row" spacing={1} sx={{ alignSelf: "flex-start" }}>
                  <Button
                    size="small"
                    startIcon={<AddIcon />}
                    onClick={() => setStage(si, { ...stage, steps: [...stage.steps, { type: "sh", text: "" }] })}
                  >
                    Add step
                  </Button>
                  {/* Plugin-contributed step pickers (e.g. gitea's "Clone from Gitea"). */}
                  {pipelineStepPickers.map(({ key, Picker }) => (
                    <Picker
                      key={key}
                      projectId={projectId}
                      onInsert={(steps) => setStage(si, { ...stage, steps: [...stage.steps, ...steps] })}
                    />
                  ))}
                </Stack>
              )}
            </Stack>
          </Paper>
        );
      })}

      {model.stages.length === 0 && (
        <Typography variant="body2" sx={{
          color: "text.secondary"
        }}>
          No stages yet.
        </Typography>
      )}

      {canEdit && (
        <Stack direction="row" spacing={1}>
          <Button
            size="small"
            variant="outlined"
            startIcon={<AddIcon />}
            onClick={() =>
              onChange((m) => ({
                ...m,
                stages: [...m.stages, { name: `Stage ${m.stages.length + 1}`, steps: [{ type: "sh", text: "" }] }],
              }))
            }
          >
            Add stage
          </Button>
          <Tooltip title={templates.length === 0 ? "Save a stage to the library first (bookmark icon on any stage)" : ""}>
            <span>
              <Button
                size="small"
                variant="outlined"
                startIcon={<BookmarkAddIcon />}
                disabled={templates.length === 0}
                onClick={(e) => setLibraryAnchor(e.currentTarget)}
              >
                From library
              </Button>
            </span>
          </Tooltip>
          <Menu anchorEl={libraryAnchor} open={Boolean(libraryAnchor)} onClose={() => setLibraryAnchor(null)}>
            {templates.map((t) => (
              <MenuItem
                key={t.id}
                onClick={() => {
                  setLibraryAnchor(null);
                  onChange((m) => ({
                    ...m,
                    stages: [
                      ...m.stages,
                      { name: t.name, steps: parseStepsJson(t.stepsJson), templateRef: t.refCode },
                    ],
                  }));
                }}
              >
                <Stack direction="row" spacing={1} sx={{
                  alignItems: "center"
                }}>
                  <Chip size="small" variant="outlined" color="secondary" label={t.refCode} />
                  <Typography variant="body2">{t.name}</Typography>
                  <Typography variant="caption" sx={{
                    color: "text.secondary"
                  }}>
                    {parseStepsJson(t.stepsJson).length} step{parseStepsJson(t.stepsJson).length === 1 ? "" : "s"}
                  </Typography>
                </Stack>
              </MenuItem>
            ))}
          </Menu>
        </Stack>
      )}
    </Stack>
  );
}

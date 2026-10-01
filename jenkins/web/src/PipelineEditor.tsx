import { useEffect, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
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
import CallMergeIcon from "@mui/icons-material/CallMerge";
import CallSplitIcon from "@mui/icons-material/CallSplit";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlined";
import LinkOffIcon from "@mui/icons-material/LinkOff";
import SyncIcon from "@mui/icons-material/Sync";
import UploadIcon from "@mui/icons-material/Upload";
import { useCreateStageTemplateMutation, useGetStageTemplatesQuery, useUpdateStageTemplateMutation } from "./endpoints";
import type { PipelineDto, StageTemplateDto } from "./pipelineTypes";
import { slotContributions } from "@agileplanner/plugin-sdk";
import {
  PIPELINE_ACTION,
  PIPELINE_STEP_PICKER,
  type PipelineActionContext,
  type PipelineStepPickerContext,
} from "./slots";
import { ReferencesPanel } from "@agileplanner/plugin-sdk";
import {
  STEP_TYPES,
  generateJenkinsfile,
  parseJenkinsfile,
  parseStepsJson,
  stepsKey,
  type PipelineModel,
  type PipelineNode,
  type PipelineStage,
  type PipelineStep,
  type StepType,
} from "./jenkinsfile";
import {
  addBranch,
  addGroup,
  canGroup,
  deleteBranch,
  duplicateBranchNames,
  group,
  moveBranch,
  moveBranchOut,
  moveIntoGroup,
  moved,
  setBranch,
  ungroup,
  ungroupOrder,
} from "./pipelineNodes";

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
      setViewError("This Jenkinsfile uses constructs the visual editor can't represent (script blocks, environment, parallel...). Keep editing it as code.");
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
          {/* Everything contributed to this plugin's action slot, its own "Run" included. Each
              decides its own visibility. */}
          {slotContributions<PipelineActionContext>(PIPELINE_ACTION).map(({ key, Component }) => (
            <Component key={key} pipeline={pipeline} canEdit={canEdit} />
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
              {saving ? "Saving..." : "Save"}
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
          Created {new Date(pipeline.createdAt).toLocaleDateString()} by {pipeline.createdByName} | Work items can
          reference this as {pipeline.refCode}.
        </Typography>
      </Stack>

      <Dialog open={confirmingDelete} onClose={() => setConfirmingDelete(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Delete pipeline?</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            {pipeline.refCode} "{name}" will be removed. The CI job it references is not affected.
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

/**
 * One stage, as a card: its name, its library link, and its steps as individual rows.
 *
 * Used for sequential stages AND parallel branches, because they are the same thing - which is why
 * the stage library keeps working inside a group with no changes at all. What differs between the
 * two is only the buttons in the header, which the caller supplies.
 */
function StageCard({
  stage,
  label,
  canEdit,
  projectId,
  templates,
  showAgent,
  actions,
  onChange,
  onCreateTemplate,
  onUpdateTemplate,
}: {
  stage: PipelineStage;
  label: string;
  canEdit: boolean;
  projectId: number;
  templates: StageTemplateDto[];
  /** The per-branch agent field. Only meaningful inside a group, which is where the reason to use
   * it lives: the same suite on two platforms. */
  showAgent: boolean;
  actions: React.ReactNode;
  onChange: (stage: PipelineStage) => void;
  onCreateTemplate: (name: string, steps: PipelineStep[]) => Promise<StageTemplateDto>;
  onUpdateTemplate: (id: number, name: string, steps: PipelineStep[]) => void;
}) {
  const library = (() => {
    if (!stage.templateRef) return null;
    const template = templates.find((t) => t.refCode === stage.templateRef) ?? null;
    return {
      template,
      differs: template != null && stepsKey(parseStepsJson(template.stepsJson)) !== stepsKey(stage.steps),
    };
  })();

  return (
    <Paper variant="outlined" sx={{ p: 1.5, bgcolor: "board.bucket" }}>
      <Stack spacing={1}>
        <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
          <Chip size="small" label={label} />
          <TextField
            size="small"
            fullWidth
            placeholder="Stage name"
            value={stage.name}
            onChange={(e) => onChange({ ...stage, name: e.target.value })}
            disabled={!canEdit}
          />
          {library && (
            <Tooltip
              title={
                !library.template
                  ? `Linked to ${stage.templateRef}, which no longer exists in the library`
                  : library.differs
                    ? `Linked to ${library.template.name} (${stage.templateRef}) - local steps differ`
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
                  onClick={() => onChange({ ...stage, steps: parseStepsJson(library.template!.stepsJson) })}>
                  <SyncIcon fontSize="inherit" />
                </IconButton>
              </Tooltip>
              <Tooltip title={`Push these steps to the library - updates ${stage.templateRef} everywhere it's used`}>
                <IconButton size="small"
                  onClick={() => onUpdateTemplate(library.template!.id, library.template!.name, stage.steps)}>
                  <UploadIcon fontSize="inherit" />
                </IconButton>
              </Tooltip>
            </>
          )}
          {canEdit && library && (
            <Tooltip title="Detach from the library (keeps the steps, drops the link)">
              <IconButton size="small" onClick={() => onChange({ name: stage.name, steps: stage.steps })}>
                <LinkOffIcon fontSize="inherit" />
              </IconButton>
            </Tooltip>
          )}
          {canEdit && !library && (
            <Tooltip title="Save this stage to the project's library for reuse in other pipelines">
              <IconButton size="small"
                onClick={() => {
                  void onCreateTemplate(stage.name, stage.steps).then((t) =>
                    onChange({ ...stage, templateRef: t.refCode }));
                }}>
                <BookmarkAddIcon fontSize="inherit" />
              </IconButton>
            </Tooltip>
          )}
          {actions}
        </Stack>

        {showAgent && (
          <TextField
            size="small"
            label="Agent label"
            placeholder="(inherit)"
            helperText="Leave empty to use the pipeline's agent"
            value={stage.agent ?? ""}
            onChange={(e) => {
              const agent = e.target.value.trim();
              // Undefined rather than "": an empty string would emit an agent line and change the
              // generated file for people who never touched this field.
              const next: PipelineStage = { ...stage };
              if (agent) next.agent = agent;
              else delete next.agent;
              onChange(next);
            }}
            disabled={!canEdit}
            sx={{ maxWidth: 280 }}
          />
        )}

        {/* Steps */}
        <Stack spacing={0.75}>
          {stage.steps.map((step, pi) => {
            const meta = STEP_TYPES.find((t) => t.value === step.type);
            return (
              <Stack key={pi} direction="row" spacing={1} sx={{ alignItems: "center" }}>
                <TextField
                  select
                  size="small"
                  value={step.type}
                  onChange={(e) => {
                    const type = e.target.value as StepType;
                    onChange({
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
                    onChange({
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
                      onClick={() => onChange({ ...stage, steps: moved(stage.steps, pi, pi - 1) })}>
                      <ArrowUpwardIcon fontSize="inherit" />
                    </IconButton>
                    <IconButton size="small" title="Move step down" disabled={pi === stage.steps.length - 1}
                      onClick={() => onChange({ ...stage, steps: moved(stage.steps, pi, pi + 1) })}>
                      <ArrowDownwardIcon fontSize="inherit" />
                    </IconButton>
                    <IconButton size="small" title="Delete step"
                      onClick={() => onChange({ ...stage, steps: stage.steps.filter((_, i) => i !== pi) })}>
                      <DeleteOutlineIcon fontSize="inherit" />
                    </IconButton>
                  </>
                )}
              </Stack>
            );
          })}
          {stage.steps.length === 0 && (
            <Typography variant="caption" sx={{ color: "text.secondary" }}>
              No steps - add one below.
            </Typography>
          )}
        </Stack>

        {canEdit && (
          <Stack direction="row" spacing={1} sx={{ alignSelf: "flex-start" }}>
            <Button
              size="small"
              startIcon={<AddIcon />}
              onClick={() => onChange({ ...stage, steps: [...stage.steps, { type: "sh", text: "" }] })}
            >
              Add step
            </Button>
            {/* Step pickers contributed by other plugins (e.g. gitea's "Clone from Gitea"). */}
            {slotContributions<PipelineStepPickerContext>(PIPELINE_STEP_PICKER).map(({ key, Component }) => (
              <Component
                key={key}
                projectId={projectId}
                onInsert={(steps) => onChange({ ...stage, steps: [...stage.steps, ...steps] })}
              />
            ))}
          </Stack>
        )}
      </Stack>
    </Paper>
  );
}

/**
 * Structured Jenkinsfile editing: the agent, then each position in the pipeline as a card - a stage,
 * or a group of stages that run at the same time (Specs/PipelineEditor.md, "Authoring parallel
 * stages"). The canonical Jenkinsfile is generated from this model on save/view-switch.
 *
 * Everything reorders with buttons rather than dragging. That is deliberate: it is already
 * keyboard-reachable, and making the one genuinely new interaction here drag-only would put it out
 * of reach of anyone without a mouse.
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
  const [branchLibrary, setBranchLibrary] = useState<{ anchor: HTMLElement; group: number } | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [ungrouping, setUngrouping] = useState<number | null>(null);

  /** Any structural change invalidates positions, so the selection goes with it. */
  const restructure = (updater: (m: PipelineModel) => PipelineModel) => {
    setSelected([]);
    onChange(updater);
  };

  const setNode = (index: number, node: PipelineNode) =>
    onChange((m) => ({ ...m, nodes: m.nodes.map((n, i) => (i === index ? node : n)) }));

  const groupVerdict = canGroup(model, selected);

  return (
    <Stack spacing={1.5}>
      {/* Agent */}
      <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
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
          <MenuItem value="label">By label...</MenuItem>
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

      {model.nodes.map((node, ni) => {
        const moveButtons = (title: string) => (
          <>
            <IconButton size="small" title={`Move ${title} up`} disabled={ni === 0}
              onClick={() => restructure((m) => ({ ...m, nodes: moved(m.nodes, ni, ni - 1) }))}>
              <ArrowUpwardIcon fontSize="inherit" />
            </IconButton>
            <IconButton size="small" title={`Move ${title} down`} disabled={ni === model.nodes.length - 1}
              onClick={() => restructure((m) => ({ ...m, nodes: moved(m.nodes, ni, ni + 1) }))}>
              <ArrowDownwardIcon fontSize="inherit" />
            </IconButton>
          </>
        );

        if (node.kind === "stage") {
          const neighbourGroup =
            model.nodes[ni - 1]?.kind === "parallel" ? ni - 1
            : model.nodes[ni + 1]?.kind === "parallel" ? ni + 1
            : null;
          return (
            <Stack key={ni} direction="row" spacing={1} sx={{ alignItems: "flex-start" }}>
              {canEdit && (
                <Checkbox
                  size="small"
                  sx={{ mt: 1 }}
                  checked={selected.includes(ni)}
                  onChange={(e) =>
                    setSelected((s) => (e.target.checked ? [...s, ni] : s.filter((i) => i !== ni)))
                  }
                  slotProps={{ input: { "aria-label": `Select ${node.stage.name || "stage"}` } }}
                />
              )}
              <Box sx={{ flex: 1 }}>
                <StageCard
                  stage={node.stage}
                  label={`Stage ${ni + 1}`}
                  canEdit={canEdit}
                  projectId={projectId}
                  templates={templates}
                  showAgent={false}
                  onChange={(stage) => setNode(ni, { kind: "stage", stage })}
                  onCreateTemplate={onCreateTemplate}
                  onUpdateTemplate={onUpdateTemplate}
                  actions={canEdit && (
                    <>
                      {neighbourGroup !== null && (
                        <Tooltip title="Move this stage into the group beside it, to run at the same time">
                          <IconButton size="small"
                            onClick={() => restructure((m) => moveIntoGroup(m, ni, neighbourGroup))}>
                            <CallMergeIcon fontSize="inherit" />
                          </IconButton>
                        </Tooltip>
                      )}
                      {moveButtons("stage")}
                      <IconButton size="small" title="Delete stage"
                        onClick={() => restructure((m) => ({ ...m, nodes: m.nodes.filter((_, i) => i !== ni) }))}>
                        <DeleteOutlineIcon fontSize="inherit" />
                      </IconButton>
                    </>
                  )}
                />
              </Box>
            </Stack>
          );
        }

        const duplicates = duplicateBranchNames(node.branches);
        return (
          <Paper key={ni} variant="outlined" sx={{ p: 1.5, borderStyle: "dashed" }}>
            <Stack spacing={1}>
              <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                <Chip size="small" color="secondary" label="Parallel" />
                <TextField
                  size="small"
                  fullWidth
                  placeholder="Group name"
                  value={node.name}
                  onChange={(e) => setNode(ni, { ...node, name: e.target.value })}
                  disabled={!canEdit}
                />
                {canEdit && (
                  <>
                    {moveButtons("group")}
                    <IconButton size="small" title="Delete group and its branches"
                      onClick={() => restructure((m) => ({ ...m, nodes: m.nodes.filter((_, i) => i !== ni) }))}>
                      <DeleteOutlineIcon fontSize="inherit" />
                    </IconButton>
                  </>
                )}
              </Stack>

              <Typography variant="caption" sx={{ color: "text.secondary" }}>
                Runs its branches at the same time. The group itself runs nothing.
              </Typography>

              {canEdit && (
                <FormControlLabel
                  control={
                    <Checkbox
                      size="small"
                      checked={node.failFast}
                      onChange={(e) => setNode(ni, { ...node, failFast: e.target.checked })}
                    />
                  }
                  label={<Typography variant="body2">Fail fast - stop the others when one fails</Typography>}
                />
              )}

              {node.name.trim() === "" && (
                // Not cosmetic: the group's name becomes the container stage's name, and a stage
                // with no name is not something Jenkins will run. New groups are named for you, so
                // this only appears when somebody clears the field.
                <Alert severity="warning" variant="outlined">
                  This group needs a name - it becomes a stage in the Jenkinsfile, and every stage
                  needs one.
                </Alert>
              )}
              {node.branches.length === 1 && (
                <Alert severity="info" variant="outlined">
                  {node.name || "This group"} has one branch, so it runs no differently from a normal stage.
                </Alert>
              )}
              {duplicates.length > 0 && (
                <Alert severity="warning" variant="outlined">
                  Two branches are called "{duplicates[0]}". Jenkins identifies branches by name, and so
                  does the run view - give them different names.
                </Alert>
              )}

              <Stack spacing={1} sx={{ pl: 1, borderLeft: 2, borderColor: "divider" }}>
                {node.branches.map((branch, bi) => (
                  <StageCard
                    key={bi}
                    stage={branch}
                    label={`Branch ${bi + 1}`}
                    canEdit={canEdit}
                    projectId={projectId}
                    templates={templates}
                    showAgent
                    onChange={(stage) => onChange((m) => setBranch(m, ni, bi, stage))}
                    onCreateTemplate={onCreateTemplate}
                    onUpdateTemplate={onUpdateTemplate}
                    actions={canEdit && (
                      <>
                        <IconButton size="small" title="Move branch up" disabled={bi === 0}
                          onClick={() => onChange((m) => moveBranch(m, ni, bi, bi - 1))}>
                          <ArrowUpwardIcon fontSize="inherit" />
                        </IconButton>
                        <IconButton size="small" title="Move branch down"
                          disabled={bi === node.branches.length - 1}
                          onClick={() => onChange((m) => moveBranch(m, ni, bi, bi + 1))}>
                          <ArrowDownwardIcon fontSize="inherit" />
                        </IconButton>
                        <Tooltip title="Take this branch out of the group; it runs after the group instead">
                          <IconButton size="small"
                            onClick={() => restructure((m) => moveBranchOut(m, ni, bi))}>
                            <CallSplitIcon fontSize="inherit" />
                          </IconButton>
                        </Tooltip>
                        <IconButton size="small" title="Delete branch"
                          onClick={() => restructure((m) => deleteBranch(m, ni, bi))}>
                          <DeleteOutlineIcon fontSize="inherit" />
                        </IconButton>
                      </>
                    )}
                  />
                ))}
              </Stack>

              {canEdit && (
                <Stack direction="row" spacing={1} sx={{ alignSelf: "flex-start", flexWrap: "wrap" }}>
                  <Button size="small" startIcon={<AddIcon />}
                    onClick={() => onChange((m) => addBranch(m, ni, {
                      name: `Branch ${node.branches.length + 1}`, steps: [{ type: "sh", text: "" }],
                    }))}>
                    Add branch
                  </Button>
                  <Button size="small" startIcon={<BookmarkAddIcon />} disabled={templates.length === 0}
                    onClick={(e) => setBranchLibrary({ anchor: e.currentTarget, group: ni })}>
                    From library
                  </Button>
                  <Button size="small" onClick={() => setUngrouping(ni)}>
                    Run in sequence
                  </Button>
                </Stack>
              )}
            </Stack>
          </Paper>
        );
      })}

      {model.nodes.length === 0 && (
        <Typography variant="body2" sx={{ color: "text.secondary" }}>
          No stages yet.
        </Typography>
      )}

      {/* Grouping the current selection. Present only when it could apply, so the toolbar does not
          sit there empty - but once two things are selected it explains itself rather than
          disappearing when they are not adjacent. */}
      {canEdit && selected.length > 0 && (
        <Alert
          severity={groupVerdict.ok ? "info" : "warning"}
          variant="outlined"
          action={groupVerdict.ok && (
            <Button size="small" onClick={() => restructure((m) => group(m, selected))}>
              Run in parallel
            </Button>
          )}
        >
          {groupVerdict.ok
            ? `Run ${selected.length} selected stages at the same time.`
            : groupVerdict.reason}
        </Alert>
      )}

      {canEdit && (
        <Stack direction="row" spacing={1} sx={{ flexWrap: "wrap" }}>
          <Button
            size="small"
            variant="outlined"
            startIcon={<AddIcon />}
            onClick={() =>
              restructure((m) => ({
                ...m,
                nodes: [...m.nodes, {
                  kind: "stage",
                  stage: { name: `Stage ${m.nodes.length + 1}`, steps: [{ type: "sh", text: "" }] },
                }],
              }))
            }
          >
            Add stage
          </Button>
          <Button size="small" variant="outlined" startIcon={<AddIcon />}
            onClick={() => restructure(addGroup)}>
            Add parallel group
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
                  restructure((m) => ({
                    ...m,
                    nodes: [...m.nodes, {
                      kind: "stage",
                      stage: { name: t.name, steps: parseStepsJson(t.stepsJson), templateRef: t.refCode },
                    }],
                  }));
                }}
              >
                <TemplateRow template={t} />
              </MenuItem>
            ))}
          </Menu>
        </Stack>
      )}

      {/* The same library menu, targeting one group's branches. */}
      <Menu
        anchorEl={branchLibrary?.anchor ?? null}
        open={Boolean(branchLibrary)}
        onClose={() => setBranchLibrary(null)}
      >
        {templates.map((t) => (
          <MenuItem
            key={t.id}
            onClick={() => {
              const target = branchLibrary?.group;
              setBranchLibrary(null);
              if (target != null) {
                onChange((m) => addBranch(m, target, {
                  name: t.name, steps: parseStepsJson(t.stepsJson), templateRef: t.refCode,
                }));
              }
            }}
          >
            <TemplateRow template={t} />
          </MenuItem>
        ))}
      </Menu>

      {/* Ungrouping is the one lossy direction - parallel has no order, sequence does - so it names
          the order it is about to invent rather than just doing it. */}
      <Dialog open={ungrouping !== null} onClose={() => setUngrouping(null)}>
        <DialogTitle>Run these in sequence?</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            {ungrouping !== null && (() => {
              const names = ungroupOrder(model, ungrouping).map((n) => n || "(unnamed)");
              return `${names.length} branches become ${names.length} stages, running one after another in the order shown: ${names.join(", then ")}. Reorder them first if that is not what you want.`;
            })()}
          </Typography>
          {ungrouping !== null
            && (model.nodes[ungrouping] as Extract<PipelineNode, { kind: "parallel" }> | undefined)
              ?.branches.some((b) => b.agent) && (
            <Alert severity="info" variant="outlined" sx={{ mt: 1.5 }}>
              Some branches run on their own agent. Those settings are kept, which is legal but rarely
              what you want on a sequential stage.
            </Alert>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setUngrouping(null)}>Cancel</Button>
          <Button
            variant="contained"
            onClick={() => {
              const target = ungrouping;
              setUngrouping(null);
              if (target !== null) restructure((m) => ungroup(m, target));
            }}
          >
            Run in sequence
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}

/** One row in a stage-library menu. Shared by the pipeline-level and branch-level menus. */
function TemplateRow({ template }: { template: StageTemplateDto }) {
  const steps = parseStepsJson(template.stepsJson);
  return (
    <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
      <Chip size="small" variant="outlined" color="secondary" label={template.refCode} />
      <Typography variant="body2">{template.name}</Typography>
      <Typography variant="caption" sx={{ color: "text.secondary" }}>
        {steps.length} step{steps.length === 1 ? "" : "s"}
      </Typography>
    </Stack>
  );
}

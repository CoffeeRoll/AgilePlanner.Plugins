import { Button, IconButton, MenuItem, Stack, TextField, Typography } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import ArrowUpwardIcon from "@mui/icons-material/ArrowUpward";
import ArrowDownwardIcon from "@mui/icons-material/ArrowDownward";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlined";
import { slotContributions } from "@agileplanner/plugin-sdk";
import { PIPELINE_STEP_PICKER, type PipelineStepPickerContext } from "./slots";
import { STEP_TYPES, type PipelineStep, type StepType } from "./jenkinsfile";

/** Move an array element and return a new array; no-op when out of bounds. */
function moved<T>(items: T[], from: number, to: number): T[] {
  if (to < 0 || to >= items.length) return items;
  const next = [...items];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

/**
 * A controlled editor for a pipeline stage's steps: one row per step (type + argument) with
 * add / move / delete and the plugin-contributed step pickers (e.g. Gitea's "Clone from Gitea").
 * Shared by the visual pipeline editor's stages and the stage-library editor.
 */
export default function PipelineStepsEditor({
  steps,
  onChange,
  canEdit,
  projectId,
}: {
  steps: PipelineStep[];
  onChange: (next: PipelineStep[]) => void;
  canEdit: boolean;
  projectId: number;
}) {
  const setStep = (index: number, patch: Partial<PipelineStep>) =>
    onChange(steps.map((s, i) => (i === index ? { ...s, ...patch } : s)));

  return (
    <Stack spacing={0.75}>
      {steps.map((step, pi) => {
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
                setStep(pi, { type, text: type === "checkout" ? "" : step.text });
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
              onChange={(e) => setStep(pi, { text: e.target.value })}
              disabled={!canEdit || step.type === "checkout"}
              slotProps={{ input: { sx: { fontFamily: "monospace", fontSize: "0.85rem" } } }}
            />
            {canEdit && (
              <>
                <IconButton size="small" title="Move step up" disabled={pi === 0} onClick={() => onChange(moved(steps, pi, pi - 1))}>
                  <ArrowUpwardIcon fontSize="inherit" />
                </IconButton>
                <IconButton size="small" title="Move step down" disabled={pi === steps.length - 1} onClick={() => onChange(moved(steps, pi, pi + 1))}>
                  <ArrowDownwardIcon fontSize="inherit" />
                </IconButton>
                <IconButton size="small" title="Delete step" onClick={() => onChange(steps.filter((_, i) => i !== pi))}>
                  <DeleteOutlineIcon fontSize="inherit" />
                </IconButton>
              </>
            )}
          </Stack>
        );
      })}
      {steps.length === 0 && (
        <Typography variant="caption" sx={{
          color: "text.secondary"
        }}>
          No steps — add one below.
        </Typography>
      )}
      {canEdit && (
        <Stack direction="row" spacing={1} sx={{ alignSelf: "flex-start", mt: 0.5 }}>
          <Button size="small" startIcon={<AddIcon />} onClick={() => onChange([...steps, { type: "sh", text: "" }])}>
            Add step
          </Button>
          {slotContributions<PipelineStepPickerContext>(PIPELINE_STEP_PICKER).map(({ key, Component }) => (
            <Component key={key} projectId={projectId} onInsert={(inserted) => onChange([...steps, ...inserted])} />
          ))}
        </Stack>
      )}
    </Stack>
  );
}

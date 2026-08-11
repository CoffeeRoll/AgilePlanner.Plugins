import { useState } from "react";
import { Alert, Box, Chip, CircularProgress, Link, Paper, Stack, Typography } from "@mui/material";
import {
  useGetPipelineRunsQuery,
  useGetPipelineStageLogQuery,
  type PipelineRunStage,
  type RunStatus,
} from "./endpoints";

/**
 * The current run's stages, so a user can watch a pipeline without leaving the app.
 *
 * Implements "Live run visibility" in Specs/PipelineEditor.md. Two behaviours there are load
 * bearing and easy to lose in a later edit:
 *
 * - Polling stops when nothing is live. The server derives `isLive`, so this component never has
 *   to know which statuses still move, and a finished run costs no requests.
 * - Every "no data" case is a stated message, never a spinner that does not resolve. CI being
 *   unreachable must not make the editor above look broken.
 */
export function RunStageStrip({ pipelineId }: { pipelineId: number }) {
  const [openStage, setOpenStage] = useState<PipelineRunStage | null>(null);

  const { data, isLoading, isError } = useGetPipelineRunsQuery(pipelineId, {
    // A build is a minutes-long thing, so polling beats a socket - but only while something can
    // change. 0 disables it.
    pollingInterval: 3000,
    skipPollingIfUnfocused: true,
  });

  const latest = data?.runs?.[0];

  if (isLoading) {
    return (
      <Stack direction="row" spacing={1} sx={{ alignItems: "center", py: 1 }}>
        <CircularProgress size={16} />
        <Typography variant="body2" sx={{
          color: "text.secondary"
        }}>Checking CI...</Typography>
      </Stack>
    );
  }

  // Each of these is a normal state with a different cause, so each says which one it is rather
  // than collapsing into one unhelpful "no runs".
  if (isError) {
    return <Quiet>The CI service could not be reached. This does not affect editing.</Quiet>;
  }
  if (data?.notLinked) {
    return <Quiet>Not linked to CI. Run this pipeline once to create its job.</Quiet>;
  }
  if (data?.unavailable) {
    return <Alert severity="info" variant="outlined" sx={{ my: 1 }}>{data.unavailable}</Alert>;
  }
  if (data?.stageDetailUnavailable) {
    return <Quiet>
      This CI server does not expose per-stage detail, so only the overall build status is
      available.
    </Quiet>;
  }
  if (!latest) {
    return <Quiet>No runs yet.</Quiet>;
  }

  return (
    <Box sx={{ my: 1 }}>
      <Stack direction="row" spacing={1} sx={{ alignItems: "baseline", mb: 1 }}>
        <Typography variant="subtitle2">Run #{latest.number}</Typography>
        <StatusChip status={latest.status} />
        {latest.durationMs > 0 && (
          <Typography variant="caption" sx={{
            color: "text.secondary"
          }}>
            {formatDuration(latest.durationMs)}
          </Typography>
        )}
        <Box sx={{ flex: 1 }} />
        {latest.url && (
          // Kept, but no longer the first thing anyone reaches for.
          <Link href={latest.url} target="_blank" rel="noopener" variant="caption">
            Open in Jenkins
          </Link>
        )}
      </Stack>

      {latest.stages.length === 0 ? (
        <Quiet>Queued - no stages have started yet.</Quiet>
      ) : (
        <Stack direction="row" spacing={1} sx={{ flexWrap: "wrap", gap: 1 }}>
          {latest.stages.map((stage) => (
            <StageTile
              key={stage.id}
              stage={stage}
              onOpen={() => stage.hasLog && setOpenStage(stage)}
            />
          ))}
        </Stack>
      )}

      {openStage && (
        <StageLog
          pipelineId={pipelineId}
          runNumber={latest.number}
          stage={openStage}
          onClose={() => setOpenStage(null)}
        />
      )}
    </Box>
  );
}

/** One stage. Clicking opens its log, which is what makes the Jenkins UI optional. */
function StageTile({ stage, onOpen }: { stage: PipelineRunStage; onOpen: () => void }) {
  return (
    <Paper
      variant="outlined"
      onClick={onOpen}
      sx={{
        px: 1.5, py: 1, minWidth: 140,
        cursor: stage.hasLog ? "pointer" : "default",
        borderColor: stage.status === "Failed" ? "error.main" : undefined,
      }}
    >
      <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
        {stage.status === "Running" && <CircularProgress size={12} />}
        <Typography variant="body2" noWrap>{stage.name}</Typography>
      </Stack>
      <Stack direction="row" spacing={1} sx={{ alignItems: "center", mt: 0.5 }}>
        <StatusChip status={stage.status} />
        {stage.durationMs > 0 && (
          <Typography variant="caption" sx={{
            color: "text.secondary"
          }}>
            {formatDuration(stage.durationMs)}
          </Typography>
        )}
      </Stack>
    </Paper>
  );
}

/** The log, inline. Not a modal: hiding the strip to read a stage defeats the point. */
function StageLog({
  pipelineId, runNumber, stage, onClose,
}: {
  pipelineId: number;
  runNumber: number;
  stage: PipelineRunStage;
  onClose: () => void;
}) {
  const { data, isLoading } = useGetPipelineStageLogQuery({
    pipelineId, number: runNumber, stageId: stage.id,
  });

  return (
    <Paper variant="outlined" sx={{ mt: 1.5, p: 1.5 }}>
      <Stack direction="row" spacing={1} sx={{ alignItems: "center", mb: 1 }}>
        <Typography variant="subtitle2">{stage.name}</Typography>
        <Box sx={{ flex: 1 }} />
        <Link component="button" variant="caption" onClick={onClose}>Close</Link>
      </Stack>
      {isLoading ? (
        <CircularProgress size={16} />
      ) : (
        <Box
          component="pre"
          sx={{
            m: 0, maxHeight: 320, overflow: "auto", fontSize: 12,
            whiteSpace: "pre-wrap", wordBreak: "break-word",
          }}
        >
          {data?.text?.trim() || data?.unavailable || "No output for this stage."}
        </Box>
      )}
    </Paper>
  );
}

/**
 * Status as a label, never colour alone - the difference between succeeded and failed has to
 * survive a monochrome screen and the most common forms of colour blindness.
 */
function StatusChip({ status }: { status: RunStatus }) {
  const color = ({
    Succeeded: "success", Failed: "error", Unstable: "warning",
    Running: "info", AwaitingInput: "warning",
  } as const)[status as string] ?? "default";

  return <Chip size="small" variant="outlined" color={color} label={LABELS[status] ?? status} />;
}

const LABELS: Record<string, string> = {
  Pending: "Pending",
  Running: "Running",
  Succeeded: "Succeeded",
  Failed: "Failed",
  Unstable: "Unstable",
  Aborted: "Aborted",
  Skipped: "Skipped",
  AwaitingInput: "Waiting for input",
  Unknown: "Unknown",
};

function Quiet({ children }: { children: React.ReactNode }) {
  return (
    <Typography
      variant="body2"
      sx={{
        color: "text.secondary",
        py: 1
      }}>{children}</Typography>
  );
}

/** Compact and human: "8s", "2m 14s", "1h 3m". */
export function formatDuration(ms: number): string {
  const total = Math.round(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

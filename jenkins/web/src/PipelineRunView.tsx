import { useMemo, useState } from "react";
import { Alert, Box, Chip, CircularProgress, Link, Paper, Stack, Typography } from "@mui/material";
import type { PipelineDto } from "./pipelineTypes";
import {
  useGetBuildNoticesQuery,
  useGetPipelineRunQuery,
  useGetPipelineRunsQuery,
  useGetPipelineStageLogQuery,
  type PipelineRun,
} from "./endpoints";
import { buildRunGraph, parseStageOutline, type GraphNode } from "./runGraph";
import { StageGraph, StatusChip, statusLabel } from "./StageGraph";
import { formatDuration } from "./duration";
import { apiMessageText, formatDate, useLiveNotice, useLiveStatus, useTranslation } from "@agileplanner/plugin-sdk";
import { PLUGIN_NAME, RUN_TOPIC } from "./liveTopics";

/**
 * A pipeline's current run: the whole pipeline drawn as a graph, with state on each stage.
 *
 * Was `RunStageStrip`, which rendered only the stages a run had REACHED - so a build in its first
 * thirty seconds was one tile in an empty row, and "what is left" had no answer on screen. The
 * stages now come from the definition (which we own) and their state from the run
 * (Specs/PipelineEditor.md, "The run graph").
 *
 * Two behaviours here are load bearing and easy to lose in a later edit:
 *
 * - Polling SLOWS when nothing is live; it does not stop. The server derives `isLive`, so this
 *   never has to know which statuses still move. Stopping outright would mean a build started
 *   anywhere else never appears here at all.
 * - Every "no data" case is a stated message, never a spinner that does not resolve. CI being
 *   unreachable must not make the page look broken.
 */
export function PipelineRunView({ pipeline }: { pipeline: PipelineDto }) {
  const { t } = useTranslation();
  const [openStage, setOpenStage] = useState<GraphNode | null>(null);
  // Which run is on screen; null means "whatever is newest", so a new build takes over the view
  // rather than pinning it to the number that happened to be latest when the page opened.
  const [selectedNumber, setSelectedNumber] = useState<number | null>(null);

  // Polling state has to be read before the query that produces it, so the first render polls and
  // subsequent ones only keep polling while something can still change.
  const [live, setLive] = useState(true);
  // When Jenkins reports builds back and the project's live stream is open, a build starting or
  // finishing reloads this page by itself, so between builds it only needs a slow safety net.
  const streamLive = useLiveStatus();
  const { data: buildNotices } = useGetBuildNoticesQuery();
  const told = streamLive && (buildNotices?.enabled ?? false);
  const { data, isLoading, isError, isFetching, refetch } = useGetPipelineRunsQuery(pipeline.id, {
    // A build is a minutes-long thing, so polling beats a socket - but the rate should follow
    // whether anything can still change. `isLive` is derived server-side precisely so this does
    // not have to know which statuses still move.
    //
    // The idle rate is 15s rather than 0. Stopping outright is wrong in the ordinary case: once
    // the newest run finished, nothing here would ever ask again, so starting a build - from the
    // pipelines page, from Jenkins, from anywhere - would leave this page showing the previous
    // run until somebody pressed Refresh. A page that is silently stale looks
    // exactly like a page that is up to date, which is the worst of the options.
    //
    // Triggering a run also invalidates this query (see `providesTags` in endpoints.ts), so the
    // common path is immediate and this interval is only the safety net for builds started
    // elsewhere.
    //
    // While a build runs the rate stays at 3s whatever else is true: Jenkins reports when a build
    // starts and finishes, not each stage, so stage progress can only be asked for.
    pollingInterval: live ? 3000 : told ? 60000 : 15000,
    skipPollingIfUnfocused: true,
  });
  useLiveNotice(PLUGIN_NAME, RUN_TOPIC, (notice) => {
    if (notice === null || notice.id == null || notice.id === String(pipeline.id)) void refetch();
  });

  const runs = data?.runs ?? [];
  const latest = runs[0] ?? null;

  // Poll fast while the newest run is still moving, slowly otherwise. Adjusting state during
  // render rather than in an effect: this is derived from the answer, and an effect would render
  // once with the stale value first.
  const latestIsLive = latest?.isLive ?? false;
  if (live !== latestIsLive && data !== undefined) {
    setLive(latestIsLive);
  }
  const selected = selectedNumber == null ? latest : runs.find((r) => r.number === selectedNumber) ?? null;

  // The list endpoint does not always carry per-stage detail, and an older run's stages are only
  // guaranteed by its own describe call. Fetched only when looking at something other than the
  // newest run, so the common case stays one request.
  const { data: detail } = useGetPipelineRunQuery(
    { pipelineId: pipeline.id, number: selectedNumber ?? 0 },
    { skip: selectedNumber == null },
  );
  const shown = selectedNumber == null ? latest : detail?.runs?.[0] ?? selected;

  // The definition is ours, so the shape of the pipeline is known before anything runs. Parsed
  // here rather than on the server: this page already holds the Jenkinsfile.
  const outline = useMemo(() => parseStageOutline(pipeline.definition), [pipeline.definition]);
  const graph = useMemo(
    () => buildRunGraph({ outline, run: shown, definitionUpdatedAt: pipeline.updatedAt }),
    [outline, shown, pipeline.updatedAt],
  );

  if (isLoading) {
    return (
      <Stack direction="row" spacing={1} sx={{ alignItems: "center", py: 1 }}>
        <CircularProgress size={16} />
        <Typography variant="body2" sx={{ color: "text.secondary" }}>{t("runView.checking")}</Typography>
      </Stack>
    );
  }

  // Each of these is a normal state with a different cause, so each says which one it is rather
  // than collapsing into one unhelpful "no runs".
  if (isError) {
    return <Quiet>{t("runView.unreachable")}</Quiet>;
  }
  if (data?.notLinked) {
    return <Quiet>{t("runView.notLinked")}</Quiet>;
  }
  if (data?.unavailable || data?.unavailableCoded) {
    return (
      <Alert severity="info" variant="outlined" sx={{ my: 1 }}>
        {data.unavailableCoded ? apiMessageText(data.unavailableCoded) : data.unavailable}
      </Alert>
    );
  }
  if (data?.stageDetailUnavailable) {
    return <Quiet>{t("runView.noStageDetail")}</Quiet>;
  }

  // Nothing has run, but the pipeline still has a shape - which is exactly when showing it is most
  // of the value.
  if (!latest && graph.columns.length === 0) {
    return <Quiet>{t("runView.noRuns")}</Quiet>;
  }

  return (
    <Box>
      <Stack direction="row" spacing={1} sx={{ alignItems: "center", mb: 1, flexWrap: "wrap" }}>
        {shown ? (
          <>
            <Typography variant="subtitle2">{t("runView.run", { number: shown.number })}</Typography>
            <StatusChip status={shown.status} />
            {shown.durationMs > 0 && (
              <Typography variant="caption" sx={{ color: "text.secondary" }}>
                {formatDuration(shown.durationMs, t)}
              </Typography>
            )}
            {shown.startedAt && (
              <Typography variant="caption" sx={{ color: "text.secondary" }}>
                {formatDate(shown.startedAt, "dateTime")}
              </Typography>
            )}
          </>
        ) : (
          <Typography variant="subtitle2" sx={{ color: "text.secondary" }}>
            {t("runView.noRunsPreview")}
          </Typography>
        )}
        <Box sx={{ flex: 1 }} />
        {/* Polling stops when the newest run finishes, so this is how a build started elsewhere
            gets picked up without leaving the page. */}
        <Link
          component="button"
          variant="caption"
          disabled={isFetching}
          onClick={() => void refetch()}
        >
          {isFetching ? t("runView.refreshing") : t("runView.refresh")}
        </Link>
        {shown?.url && (
          // Kept, but not the first thing anyone reaches for.
          <Link href={shown.url} target="_blank" rel="noopener" variant="caption">
            {t("runView.openJenkins")}
          </Link>
        )}
      </Stack>

      <StageGraph
        columns={graph.columns}
        selectedStageId={openStage?.stageId}
        onOpenStage={setOpenStage}
      />

      {graph.note && (
        <Typography variant="caption" sx={{ color: "text.secondary", display: "block", mt: 0.5 }}>
          {t(graph.note)}
        </Typography>
      )}

      {openStage?.stageId && shown && (
        <StageLog
          pipelineId={pipeline.id}
          runNumber={shown.number}
          stageId={openStage.stageId}
          name={openStage.name}
          onClose={() => setOpenStage(null)}
        />
      )}

      {runs.length > 1 && (
        <RunHistory
          runs={runs}
          selectedNumber={shown?.number ?? null}
          onSelect={(number) => {
            // Selecting the newest run goes back to following it, so a build started later still
            // takes over the view.
            setSelectedNumber(number === latest?.number ? null : number);
            setOpenStage(null);
          }}
        />
      )}
    </Box>
  );
}

/**
 * The last handful of runs, so "what happened last time" does not mean opening Jenkins.
 *
 * Deliberately small - orientation, not an audit log. Jenkins owns run history and ages it out;
 * this is the window it happens to be keeping.
 */
function RunHistory({
  runs,
  selectedNumber,
  onSelect,
}: {
  runs: PipelineRun[];
  selectedNumber: number | null;
  onSelect: (number: number) => void;
}) {
  const { t } = useTranslation();
  return (
    <Box sx={{ mt: 2 }}>
      <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
        {t("runView.recent")}
      </Typography>
      <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap" }}>
        {runs.map((run) => (
          <Chip
            key={run.number}
            size="small"
            clickable
            variant={run.number === selectedNumber ? "filled" : "outlined"}
            color={CHIP_COLOR[run.status] ?? "default"}
            onClick={() => onSelect(run.number)}
            label={t("runView.chip", {
              number: run.number,
              detail: run.durationMs > 0 ? formatDuration(run.durationMs, t) : statusLabel(run.status, t),
            })}
            // The state in words as well as colour - the chip colour alone is the same information
            // this page just stopped relying on everywhere else.
            title={
              run.startedAt
                ? t("runView.chipTitleAt", {
                    status: statusLabel(run.status, t),
                    when: formatDate(run.startedAt, "dateTime"),
                  })
                : statusLabel(run.status, t)
            }
          />
        ))}
      </Stack>
    </Box>
  );
}

const CHIP_COLOR: Record<string, "success" | "error" | "warning" | "info" | "default"> = {
  Succeeded: "success",
  Failed: "error",
  Unstable: "warning",
  Running: "info",
  AwaitingInput: "warning",
};

/** The log, inline. Not a modal: hiding the graph to read a stage defeats the point. */
function StageLog({
  pipelineId, runNumber, stageId, name, onClose,
}: {
  pipelineId: number;
  runNumber: number;
  stageId: string;
  name: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { data, isLoading } = useGetPipelineStageLogQuery({ pipelineId, number: runNumber, stageId });

  return (
    <Paper variant="outlined" sx={{ mt: 1.5, p: 1.5 }}>
      <Stack direction="row" spacing={1} sx={{ alignItems: "center", mb: 1 }}>
        <Typography variant="subtitle2">{name}</Typography>
        <Box sx={{ flex: 1 }} />
        <Link component="button" variant="caption" onClick={onClose}>{t("common.close")}</Link>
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
          {data?.text?.trim() ||
            (data?.unavailableCoded ? apiMessageText(data.unavailableCoded) : data?.unavailable) ||
            t("runView.noOutput")}
        </Box>
      )}
    </Paper>
  );
}

function Quiet({ children }: { children: React.ReactNode }) {
  return (
    <Typography variant="body2" sx={{ color: "text.secondary", py: 1 }}>
      {children}
    </Typography>
  );
}

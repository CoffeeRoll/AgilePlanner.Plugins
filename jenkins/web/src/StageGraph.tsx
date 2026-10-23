import { useEffect, useRef } from "react";
// Root import, not "@mui/material/styles". Only the package root is shared with the host, so a
// deep import bundles a SECOND MUI into the plugin - one that renders without the app's theme.
// The SDK's build plugin fails the build on this; tsc does not, because the deep path resolves
// perfectly well and the problem is which copy runs, not which types compile.
import { alpha, Box, CircularProgress, Paper, Stack, Typography, type Theme } from "@mui/material";
import type { GraphColumn, GraphNode } from "./runGraph";
import type { RunStatus } from "./endpoints";
import { formatDuration } from "./duration";
import { useTranslation, type PluginTranslate } from "@agileplanner/plugin-sdk";

/**
 * The pipeline, left to right, with every stage present from the start
 * (Specs/PipelineEditor.md, "The run graph").
 *
 * The behaviour that matters is what does NOT happen: the graph does not reflow as stages
 * complete. Every node exists from the first render, so progress reads as state changing in place
 * rather than tiles appearing one by one, which is the entire reason this replaced the strip.
 *
 * Purely presentational - what to draw is decided by `buildRunGraph`, which is where the
 * interesting cases live and where they are tested.
 */
export function StageGraph({
  columns,
  selectedStageId,
  onOpenStage,
}: {
  columns: GraphColumn[];
  /** The stage whose log is open, so the graph can show where the log below came from. */
  selectedStageId?: string;
  /** Called with a node that has a log. Nodes without one are not clickable. */
  onOpenStage: (node: GraphNode) => void;
}) {
  const running = columns.some((c) =>
    c.kind === "stage" ? c.node.status === "Running" : c.nodes.some((n) => n.status === "Running"),
  );

  return (
    <Box
      sx={{
        display: "flex",
        alignItems: "stretch",
        gap: 0,
        overflowX: "auto",
        pb: 1,
        // Long pipelines scroll rather than wrap: a wrapped graph loses the left-to-right reading
        // that makes it a pipeline rather than a pile of tiles.
      }}
    >
      {columns.map((column, index) => (
        <Box key={index} sx={{ display: "flex", alignItems: "center" }}>
          {index > 0 && <Connector />}
          {column.kind === "stage" ? (
            <StageNode
              node={column.node}
              onOpen={onOpenStage}
              scrollTo={running}
              selected={isSelected(column.node, selectedStageId)}
            />
          ) : (
            <ParallelColumn
              column={column}
              onOpen={onOpenStage}
              scrollTo={running}
              selectedStageId={selectedStageId}
            />
          )}
        </Box>
      ))}
    </Box>
  );
}

// ---------------------------------------------------------------------------------------
// What each state looks like
// ---------------------------------------------------------------------------------------

/**
 * Palette family per state. Not a colour literal: the host owns the theme and these have to be
 * legible in both light and dark, which a hard-coded hex is not.
 */
type Tone = "success" | "error" | "warning" | "info" | "neutral";

/**
 * One table for every state, because the alternative - a chain of ternaries per visual property -
 * is what let a state go unstyled without anything failing.
 *
 * Three independent signals per stage, deliberately: colour, a shape, and a word. Colour alone
 * fails for the ~8% of men with a colour vision deficiency and on a projector; the glyph carries
 * the glance; the word removes any doubt about which of "not run" and "not started" this is.
 */
const STATUS: Record<RunStatus, { glyph: string; labelKey: string; tone: Tone; done: boolean }> = {
  Succeeded:     { glyph: "✓", labelKey: "status.passed",     tone: "success", done: true },
  Failed:        { glyph: "✕", labelKey: "status.failed",     tone: "error",   done: true },
  Unstable:      { glyph: "!", labelKey: "status.unstable",   tone: "warning", done: true },
  Running:       { glyph: "",  labelKey: "status.running",    tone: "info",    done: false },
  AwaitingInput: { glyph: "?", labelKey: "status.waiting",    tone: "warning", done: false },
  Aborted:       { glyph: "■", labelKey: "status.aborted",    tone: "neutral", done: true },
  // The two that look alike and are not: Skipped will never run (something before it failed, or a
  // `when` excluded it), Pending has not run YET. Saying "Skipped" for both was the old behaviour
  // and it is the difference between a pipeline that is progressing and one that gave up.
  Skipped:       { glyph: "–", labelKey: "status.notRun",     tone: "neutral", done: true },
  Pending:       { glyph: "○", labelKey: "status.notStarted", tone: "neutral", done: false },
  Unknown:       { glyph: "?", labelKey: "status.unknown",    tone: "neutral", done: false },
};

/** Falls back rather than throwing: a status this build does not know is still drawable. */
function visualFor(status: RunStatus) {
  return STATUS[status] ?? STATUS.Unknown;
}

/**
 * The word for a state, for anywhere outside this file that shows one.
 *
 * Exported so the run history reads "Passed" where the graph reads "Passed". Two tables drift, and
 * a page that calls the same state two different names is a page people stop trusting.
 */
export function statusLabel(status: RunStatus, t: PluginTranslate): string {
  return t(visualFor(status).labelKey);
}

function toneColor(theme: Theme, tone: Tone): string {
  return tone === "neutral" ? theme.palette.text.disabled : theme.palette[tone].main;
}

/** The line between two columns. Deliberately plain: it conveys order, nothing else. */
function Connector() {
  return <Box sx={{ width: 24, height: 2, bgcolor: "divider", flexShrink: 0 }} />;
}

/**
 * A parallel block: branches stacked, with the container stage's name above them when the
 * Jenkinsfile gave one. The bracket is what says "these run together" without needing a legend.
 */
function ParallelColumn({
  column,
  onOpen,
  scrollTo,
  selectedStageId,
}: {
  column: Extract<GraphColumn, { kind: "parallel" }>;
  onOpen: (node: GraphNode) => void;
  scrollTo: boolean;
  selectedStageId?: string;
}) {
  return (
    <Box>
      {column.label && (
        <Typography
          variant="caption"
          sx={{ color: "text.secondary", display: "block", pl: 1, mb: 0.25 }}
        >
          {column.label}
        </Typography>
      )}
      <Stack
        spacing={1}
        sx={{
          borderLeft: 2,
          borderRight: 2,
          borderColor: "divider",
          borderRadius: 1,
          px: 1,
          py: 0.5,
        }}
      >
        {column.nodes.map((node, i) => (
          <StageNode
            key={`${node.name}-${i}`}
            node={node}
            onOpen={onOpen}
            scrollTo={scrollTo}
            selected={isSelected(node, selectedStageId)}
          />
        ))}
      </Stack>
    </Box>
  );
}

/**
 * Whether this node is the one whose log is open.
 *
 * By run-scoped stage id, not by name: a name can repeat across a pipeline (the editor warns but
 * allows it), and two nodes lighting up for one open log would be worse than none.
 */
function isSelected(node: GraphNode, selectedStageId?: string): boolean {
  return selectedStageId !== undefined && node.stageId === selectedStageId;
}

function StageNode({
  node,
  onOpen,
  scrollTo,
  selected,
}: {
  node: GraphNode;
  onOpen: (node: GraphNode) => void;
  scrollTo: boolean;
  selected: boolean;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement | null>(null);
  const scrolled = useRef(false);
  const isRunning = node.status === "Running";
  const visual = visualFor(node.status);
  const notYet = node.status === "Pending";

  useEffect(() => {
    // Bring the running stage into view ONCE. Not on every poll: yanking the viewport every three
    // seconds while somebody is reading is worse than being slightly out of view.
    if (isRunning && scrollTo && !scrolled.current) {
      scrolled.current = true;
      ref.current?.scrollIntoView({ block: "nearest", inline: "center" });
    }
  }, [isRunning, scrollTo]);

  const clickable = node.hasLog;

  return (
    <Paper
      ref={ref}
      variant="outlined"
      onClick={() => clickable && onOpen(node)}
      // A clickable node is a real control: reachable by keyboard, announced as a button, and
      // stating whether it is the current one. It was a div with an onClick, so opening a log was
      // mouse-only - the same gap the editor's button-based reordering exists to avoid.
      role={clickable ? "button" : undefined}
      tabIndex={clickable ? 0 : undefined}
      aria-current={selected ? "true" : undefined}
      onKeyDown={(e) => {
        if (clickable && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault(); // Space would otherwise scroll the page
          onOpen(node);
        }
      }}
      // The state is announced, not just drawn. A screen reader gets "Build: Passed, 8s" rather
      // than a name and some colour it cannot see.
      aria-label={
        node.durationMs > 0
          ? t("graph.nodeTimed", {
              name: node.name,
              status: t(visual.labelKey),
              duration: formatDuration(node.durationMs, t),
            })
          : t("graph.node", { name: node.name, status: t(visual.labelKey) })
      }
      sx={(theme) => {
        const color = toneColor(theme, visual.tone);
        return {
          px: 1.5,
          py: 1,
          minWidth: 168,
          flexShrink: 0,
          cursor: clickable ? "pointer" : "default",
          // The status stripe: the one element that reads from across a room, and the reason this
          // no longer looks monochrome. A thin glyph and an outlined chip were too quiet for the
          // single thing this page exists to communicate.
          borderLeft: `6px solid ${color}`,
          borderColor: alpha(color, 0.5),
          // A tint rather than a fill, so a long pipeline does not become a wall of colour and the
          // text keeps the theme's contrast.
          bgcolor: visual.tone === "neutral" ? "transparent" : alpha(color, 0.08),
          // Not-yet-run stages recede; they are context, not news. Dashed says "nothing here has
          // happened" without spending colour on it.
          opacity: notYet ? 0.6 : 1,
          borderTopStyle: notYet ? "dashed" : "solid",
          borderRightStyle: notYet ? "dashed" : "solid",
          borderBottomStyle: notYet ? "dashed" : "solid",

          // SELECTED: the stage whose log is open below.
          //
          // An outline rather than a border or a background. A border would fight the status stripe
          // for the same edge and shift the layout by its width; a background would collide with
          // the status tint, which is the one thing on this card that must stay unambiguous.
          // Outline draws outside the box, so nothing moves and nothing else is recoloured.
          //
          // Deliberately NOT colour alone: selection also raises the card and un-dims a pending
          // stage, so it survives a monochrome screen - the same rule the status states follow.
          outline: selected ? `2px solid ${theme.palette.text.primary}` : "none",
          outlineOffset: 2,
          boxShadow: selected ? 3 : undefined,
          ...(selected && notYet ? { opacity: 1 } : null),

          "&:hover": clickable ? { boxShadow: 2 } : undefined,
          // Keyboard focus must be visible on its own terms, and distinguishable from selection:
          // you can be focused on one stage while reading another's log.
          "&:focus-visible": {
            outline: `2px solid ${theme.palette.primary.main}`,
            outlineOffset: 2,
          },
        };
      }}
    >
      <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
        {isRunning ? (
          <CircularProgress size={13} color="info" />
        ) : (
          <Box
            component="span"
            aria-hidden
            sx={(theme) => ({
              color: toneColor(theme, visual.tone),
              width: 13,
              textAlign: "center",
              fontSize: 14,
              fontWeight: 700,
              lineHeight: 1,
            })}
          >
            {visual.glyph}
          </Box>
        )}
        <Typography variant="body2" noWrap title={node.name} sx={{ maxWidth: 180, fontWeight: 500 }}>
          {node.name}
        </Typography>
      </Stack>

      <Stack direction="row" spacing={0.75} sx={{ alignItems: "baseline", mt: 0.5, pl: "21px" }}>
        {/* The word, in the state's own colour. Was a Chip, which framed the text in a way that
            made a numeric fallback render as a mysterious circled digit. */}
        <Typography
          variant="caption"
          sx={(theme) => ({
            color: toneColor(theme, visual.tone),
            fontWeight: 600,
            letterSpacing: 0.2,
          })}
        >
          {t(visual.labelKey)}
        </Typography>
        {node.durationMs > 0 && (
          <Typography variant="caption" sx={{ color: "text.secondary" }}>
            · {formatDuration(node.durationMs, t)}
          </Typography>
        )}
      </Stack>
    </Paper>
  );
}

/**
 * Status as a word, never colour alone. Used by the run header beside the build number.
 */
export function StatusChip({ status }: { status: RunStatus }) {
  const { t } = useTranslation();
  const visual = visualFor(status);

  return (
    <Stack direction="row" spacing={0.5} sx={{ alignItems: "center" }}>
      {status === "Running" ? (
        <CircularProgress size={12} color="info" />
      ) : (
        <Box
          component="span"
          aria-hidden
          sx={(theme) => ({
            color: toneColor(theme, visual.tone),
            fontSize: 14,
            fontWeight: 700,
            lineHeight: 1,
          })}
        >
          {visual.glyph}
        </Box>
      )}
      <Typography
        variant="body2"
        sx={(theme) => ({ color: toneColor(theme, visual.tone), fontWeight: 600 })}
      >
        {t(visual.labelKey)}
      </Typography>
    </Stack>
  );
}

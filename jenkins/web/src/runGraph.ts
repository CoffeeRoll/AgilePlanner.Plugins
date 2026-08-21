/**
 * The shape of a pipeline, merged with what a run did to it
 * (Specs/PipelineEditor.md, "The run graph").
 *
 * Two lists answer different questions. The DEFINITION knows every stage and their order and
 * nothing about what happened; the RUN knows what happened and nothing about what has not started
 * yet. Jenkins' wfapi only ever describes the second, which is why a stage used to appear only once
 * it had been reached. Laying the run over the definition is what puts the whole pipeline on screen
 * from the first second.
 *
 * Pure, and separate from the components, because every interesting case here is a disagreement
 * between two lists and none of them need a browser to reproduce.
 */

import type { PipelineRun, PipelineRunStage, RunStatus } from "./endpoints";

/** One stage in the definition. Steps are irrelevant to the drawing. */
export interface OutlineStage {
  name: string;
}

/**
 * A column of the pipeline: one stage, or a parallel block of branches.
 *
 * A parallel block carries the name of the stage that WRAPS it, when there is one. In declarative
 * Jenkins the branches live inside a container stage (`stage('Verify') { parallel { ... } }`) which
 * runs nothing itself - so it is a label for the group, not a step before it.
 */
export type OutlineColumn =
  | { kind: "stage"; stage: OutlineStage }
  | { kind: "parallel"; label?: string; branches: OutlineStage[] };

export interface StageOutline {
  columns: OutlineColumn[];
}

export interface GraphNode {
  name: string;
  status: RunStatus;
  durationMs: number;
  hasLog: boolean;
  /** The run's id for this stage, needed to fetch its log. Absent until the stage has run. */
  stageId?: string;
}

export type GraphColumn =
  | { kind: "stage"; node: GraphNode }
  | { kind: "parallel"; label?: string; nodes: GraphNode[] };

export interface RunGraph {
  columns: GraphColumn[];
  /** Whether the definition contributed the skeleton. False means this is the run alone - either
   * there was nothing to parse, or the definition was edited after the run started. */
  definitionApplied: boolean;
  /** Why the definition was not used, when it was not. Shown quietly; never an error. */
  note?: string;
}

// ---------------------------------------------------------------------------------------
// Reading the definition
// ---------------------------------------------------------------------------------------

/**
 * A read-only outline of a Jenkinsfile: stage names, in order, with parallel blocks grouped.
 *
 * DELIBERATELY NOT `parseJenkinsfile`. That one is the editor's round-trip parser and returns null
 * on anything it cannot regenerate - `parallel` included - because a parser that accepts more than
 * the generator can write back is a parser that silently rewrites somebody's file. This one only
 * ever draws a picture, so it can afford to be lenient about constructs it does not understand, and
 * the editor's behaviour is unchanged.
 *
 * Returns null when there is nothing recognisable to draw, which is the honest answer: the merge
 * then falls back to the run alone, exactly as before this existed.
 */
export function parseStageOutline(definition: string): StageOutline | null {
  const lines = definition
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("//"));

  const columns: OutlineColumn[] = [];
  // Brace depth of the `parallel {` we are inside, or null when we are not in one. Branch stages
  // are collected until the depth returns to it.
  let parallelDepth: number | null = null;
  let parallelLabel: string | undefined;
  let branches: OutlineStage[] = [];
  let depth = 0;
  // The depth INSIDE the most recently opened top-level stage, so a `parallel {` can tell whether
  // it is that stage's whole body.
  let openStageInnerDepth: number | null = null;

  for (const line of lines) {
    const stage = matchStageName(line);

    if (stage !== null) {
      if (parallelDepth !== null) {
        branches.push({ name: stage });
      } else {
        columns.push({ kind: "stage", stage: { name: stage } });
        openStageInnerDepth = depth + countBraces(line);
      }
    } else if (parallelDepth === null && /^parallel\s*\{$/.test(line)) {
      parallelDepth = depth;
      branches = [];
      // A container stage runs nothing itself, so it labels the branches rather than preceding
      // them. Without this, `stage('Verify') { parallel { ... } }` drew a Verify column that no
      // run would ever fill, permanently pending next to the branches that actually ran.
      const last = columns[columns.length - 1];
      if (depth === openStageInnerDepth && last?.kind === "stage") {
        parallelLabel = last.stage.name;
        columns.pop();
      }
    }

    depth += countBraces(line);

    // The parallel block closed: everything collected inside it is one column.
    if (parallelDepth !== null && depth <= parallelDepth) {
      if (branches.length > 0) {
        columns.push({ kind: "parallel", label: parallelLabel, branches });
      }
      parallelDepth = null;
      parallelLabel = undefined;
      branches = [];
    }
  }

  // An unterminated parallel (a truncated or malformed file) still has usable branches.
  if (branches.length > 0) {
    columns.push({ kind: "parallel", label: parallelLabel, branches });
  }

  return columns.length > 0 ? { columns } : null;
}

/** `stage('Build') {` -> "Build". Single or double quoted, with or without spaces. */
function matchStageName(line: string): string | null {
  const match =
    line.match(/^stage\s*\(\s*'(.*?)'\s*\)\s*\{?/) ?? line.match(/^stage\s*\(\s*"(.*?)"\s*\)\s*\{?/);
  return match ? match[1].replace(/\\'/g, "'").replace(/\\\\/g, "\\") : null;
}

function countBraces(line: string): number {
  let delta = 0;
  for (const ch of line) {
    if (ch === "{") delta++;
    else if (ch === "}") delta--;
  }
  return delta;
}

// ---------------------------------------------------------------------------------------
// The merge
// ---------------------------------------------------------------------------------------

const PENDING: Pick<GraphNode, "status" | "durationMs" | "hasLog"> = {
  status: "Pending",
  durationMs: 0,
  hasLog: false,
};

/**
 * Lays a run over a definition.
 *
 * The rule, in one line: **skeleton from the definition, every state from the run.** A definition
 * stage the run has not reached is pending; a run stage the definition does not have is appended
 * rather than dropped, because the run is the record of what happened and must not be edited to
 * fit the drawing.
 */
export function buildRunGraph(input: {
  outline: StageOutline | null;
  run: PipelineRun | null;
  /** When the pipeline was last saved, for the staleness check below. */
  definitionUpdatedAt?: string | null;
}): RunGraph {
  const { outline, run, definitionUpdatedAt } = input;

  if (!run) {
    // Nothing has run yet, which is exactly when the skeleton is most of the value: the whole
    // pipeline, every stage pending.
    return outline
      ? { columns: outline.columns.map(toPendingColumn), definitionApplied: true }
      : { columns: [], definitionApplied: false };
  }

  const stale = isDefinitionNewerThanRun(definitionUpdatedAt, run.startedAt);
  if (!outline || stale) {
    return {
      columns: run.stages.map((stage) => ({ kind: "stage", node: fromRunStage(stage) })),
      definitionApplied: false,
      note: stale
        ? "This pipeline was edited after the run started, so only the stages it reached are shown."
        : undefined,
    };
  }

  // Consumed as they are matched: a name appearing twice in the definition ("Test" once per
  // branch) must bind to two different run stages, so a dictionary keyed by name is wrong here.
  const unused = run.stages.map((stage) => ({ stage, used: false }));
  const take = (name: string): PipelineRunStage | null => {
    const found = unused.find((entry) => !entry.used && entry.stage.name === name);
    if (!found) return null;
    found.used = true;
    return found.stage;
  };

  const columns: GraphColumn[] = outline.columns.map((column) =>
    column.kind === "stage"
      ? { kind: "stage", node: resolve(column.stage, take) }
      : {
          kind: "parallel",
          label: column.label,
          nodes: column.branches.map((branch) => resolve(branch, take)),
        },
  );

  // Jenkins reports the stage WRAPPING a parallel block as a stage of its own, and that stage has
  // no column here - it is the group's label, because it runs nothing and drawn separately it sat
  // permanently pending. Consumed rather than drawn, or the sweep below would append it at the end
  // and it would read as an extra stage running after everything else, out of order.
  //
  // After the columns have resolved, deliberately: a real stage sharing a name with a group gets
  // first claim on the matching run stage that way.
  for (const column of outline.columns) {
    if (column.kind === "parallel" && column.label) {
      take(column.label);
    }
  }

  // Anything the run has that the definition does not: post steps, a stage added by a shared
  // library, or simply a definition that has drifted. Shown, at the end, rather than hidden.
  for (const entry of unused) {
    if (!entry.used) {
      columns.push({ kind: "stage", node: fromRunStage(entry.stage) });
    }
  }

  return { columns, definitionApplied: true };
}

function resolve(stage: OutlineStage, take: (name: string) => PipelineRunStage | null): GraphNode {
  const match = take(stage.name);
  return match ? fromRunStage(match) : { name: stage.name, ...PENDING };
}

function fromRunStage(stage: PipelineRunStage): GraphNode {
  return {
    name: stage.name,
    status: stage.status,
    durationMs: stage.durationMs,
    hasLog: stage.hasLog,
    stageId: stage.id,
  };
}

function toPendingColumn(column: OutlineColumn): GraphColumn {
  return column.kind === "stage"
    ? { kind: "stage", node: { name: column.stage.name, ...PENDING } }
    : {
        kind: "parallel",
        label: column.label,
        nodes: column.branches.map((b) => ({ name: b.name, ...PENDING })),
      };
}

/**
 * Whether the definition on screen is newer than the run being drawn.
 *
 * Edit a Jenkinsfile while a build is running and the skeleton would describe a pipeline that build
 * never had - a plausible-looking lie, which is worse than showing less. This is deliberately
 * over-cautious: it also trips when only a step's text changed, and suppressing the skeleton
 * unnecessarily is the right direction to be wrong in.
 */
export function isDefinitionNewerThanRun(
  definitionUpdatedAt?: string | null,
  runStartedAt?: string | null,
): boolean {
  if (!definitionUpdatedAt || !runStartedAt) {
    return false; // no way to tell - prefer the fuller drawing
  }
  const edited = Date.parse(definitionUpdatedAt);
  const started = Date.parse(runStartedAt);
  if (Number.isNaN(edited) || Number.isNaN(started)) {
    return false;
  }
  return edited > started;
}

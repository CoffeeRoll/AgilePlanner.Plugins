/**
 * A structured model of a declarative Jenkinsfile, with a generator and a best-effort
 * parser, powering the visual pipeline editor. The parser handles the canonical shape this
 * module generates (agent + stages of simple steps); anything fancier (environment blocks,
 * parallel, script blocks, multi-line strings) returns null and the editor falls back to
 * code-only editing rather than corrupting the file.
 */

/**
 * One step in a pipeline stage.
 *
 * Defined here rather than imported from the SDK, which is where it used to live. Core's plugin
 * contract had no business knowing the Jenkinsfile grammar; it only carried this type because the
 * step-picker slot was declared in core (Specs/CodeQualityReview.md B2). The slot is now this
 * plugin's, so its payload is too.
 *
 * `slots.ts` publishes the part of this shape contributors may rely on: `{ type, text }`.
 */
export interface PipelineStep {
  type: "sh" | "echo" | "checkout" | "custom";
  /** Shell command, echo message, or the raw line for custom steps ("" for checkout). */
  text: string;
}

export type StepType = PipelineStep["type"];

export interface PipelineStage {
  name: string;
  steps: PipelineStep[];
  /** Ref of the library stage this was inserted from (e.g. "ST-2"). Persisted in the
   * Jenkinsfile as a "// shared: ST-2" marker so the link survives round-trips. */
  templateRef?: string;
  /** Label expression this stage runs on, overriding the pipeline's agent. Undefined means
   * inherit, which emits nothing - so a pipeline that does not use it is byte-identical to one
   * written before this existed. Only meaningful on a parallel branch today, which is where the
   * reason to use it lives: the same suite on two platforms. */
  agent?: string;
}

/**
 * One position in the pipeline: a stage, or a group of stages that run at the same time.
 *
 * A union rather than an optional `branches` on {@link PipelineStage}, because declarative Jenkins
 * requires a stage to have EITHER `steps` OR `parallel` and never both. A shape that can express
 * the illegal state is one somebody eventually constructs, and the generator would then have to
 * decide what it meant (Specs/PipelineEditor.md, "Authoring parallel stages").
 */
export type PipelineNode =
  | { kind: "stage"; stage: PipelineStage }
  | { kind: "parallel"; name: string; failFast: boolean; branches: PipelineStage[] };

export interface PipelineModel {
  /** "any", "none", or a label expression. */
  agent: string;
  nodes: PipelineNode[];
}

/** Stages that actually RUN: branches count, the stage wrapping them does not. */
export function leafStages(model: PipelineModel): PipelineStage[] {
  return model.nodes.flatMap((node) =>
    node.kind === "stage" ? [node.stage] : node.branches);
}

/** The steps the visual editor offers: a catalog key for each label, a Jenkinsfile example for each placeholder. */
export const STEP_TYPES: { value: StepType; labelKey: string; placeholder: string }[] = [
  { value: "sh", labelKey: "steps.types.sh", placeholder: "make build" }, // i18n-exempt: a Jenkinsfile snippet
  { value: "echo", labelKey: "steps.types.echo", placeholder: "Building…" }, // i18n-exempt: a Jenkinsfile snippet
  { value: "checkout", labelKey: "steps.types.checkout", placeholder: "" },
  { value: "custom", labelKey: "steps.types.custom", placeholder: "junit 'reports/**/*.xml'" }, // i18n-exempt: a Jenkinsfile snippet
];

/** Steps from a library template's stepsJson; empty when malformed. */
export function parseStepsJson(json: string): PipelineStep[] {
  try {
    const parsed: unknown = JSON.parse(json);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((s): s is PipelineStep => typeof s === "object" && s !== null && "type" in s && "text" in s)
      .map((s) => ({ type: s.type, text: String(s.text) }));
  } catch {
    return [];
  }
}

/** Stable comparison key for step lists (drives the "differs from library" indicator). */
export function stepsKey(steps: PipelineStep[]): string {
  return JSON.stringify(steps.map((s) => [s.type, s.text]));
}

const quote = (s: string) => `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
const unquote = (s: string) => s.replace(/\\'/g, "'").replace(/\\\\/g, "\\");

export function generateJenkinsfile(model: PipelineModel): string {
  const lines: string[] = ["pipeline {"];
  lines.push(
    model.agent === "any" || model.agent === "none"
      ? `    agent ${model.agent}`
      : `    agent { label ${quote(model.agent)} }`,
  );
  lines.push("");
  lines.push("    stages {");
  for (const node of model.nodes) {
    if (node.kind === "stage") {
      writeStage(lines, node.stage, 8);
      continue;
    }
    // The container carries the name declarative requires for the group and runs nothing itself.
    lines.push(`        stage(${quote(node.name)}) {`);
    lines.push("            parallel {");
    if (node.failFast) {
      lines.push("                failFast true");
    }
    for (const branch of node.branches) {
      writeStage(lines, branch, 16);
    }
    lines.push("            }");
    lines.push("        }");
  }
  lines.push("    }");
  lines.push("}");
  return lines.join("\n");
}

/**
 * One `stage(name) { steps { ... } }`, at a given indent.
 *
 * Shared by sequential stages and parallel branches because they are the same thing - which is also
 * why the stage library works inside a group with no changes.
 */
function writeStage(lines: string[], stage: PipelineStage, indent: number) {
  const pad = " ".repeat(indent);
  lines.push(`${pad}stage(${quote(stage.name)}) {`);
  if (stage.agent) {
    lines.push(`${pad}    agent { label ${quote(stage.agent)} }`);
  }
  lines.push(`${pad}    steps {`);
  if (stage.templateRef) {
    lines.push(`${pad}        // shared: ${stage.templateRef}`);
  }
  for (const step of stage.steps) {
    const body =
      step.type === "checkout" ? "checkout scm"
      : step.type === "sh" ? `sh ${quote(step.text)}`
      : step.type === "echo" ? `echo ${quote(step.text)}`
      : step.text;
    lines.push(`${pad}        ${body}`);
  }
  lines.push(`${pad}    }`);
  lines.push(`${pad}}`);
}

function classifyStep(line: string): PipelineStep {
  if (/^checkout\s+scm$/.test(line)) return { type: "checkout", text: "" };
  const sh = line.match(/^sh\s+'(.*)'$/) ?? line.match(/^sh\s+"(.*)"$/);
  if (sh) return { type: "sh", text: unquote(sh[1]) };
  const echo = line.match(/^echo\s+'(.*)'$/) ?? line.match(/^echo\s+"(.*)"$/);
  if (echo) return { type: "echo", text: unquote(echo[1]) };
  return { type: "custom", text: line };
}

/** Parses a Jenkinsfile in the canonical shape; null when it uses constructs the visual
 * editor can't represent (the caller then offers code-only editing). */
export function parseJenkinsfile(text: string): PipelineModel | null {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  let i = 0;
  while (i < lines.length && lines[i].startsWith("//")) {
    i++; // leading comments
  }
  if (i >= lines.length || lines[i] !== "pipeline {") {
    return null;
  }
  i++;

  let agent = "any";
  const nodes: PipelineNode[] = [];

  while (i < lines.length) {
    const line = lines[i];

    if (line === "}") {
      i++; // block closers (stages / pipeline)
      continue;
    }
    if (line.startsWith("//")) {
      i++; // free-floating comments are ignored (and not preserved by the visual editor)
      continue;
    }
    if (line === "agent any" || line === "agent none") {
      agent = line.slice("agent ".length);
      i++;
      continue;
    }
    const label = line.match(/^agent\s*\{\s*label\s+'(.*)'\s*\}$/);
    if (label) {
      agent = unquote(label[1]);
      i++;
      continue;
    }
    if (line === "stages {") {
      i++;
      continue;
    }

    if (matchStageOpen(line)) {
      // A stage here is one of two shapes, and which one is decided by the line after it: a
      // `parallel {` makes this the container for a group, anything else makes it an ordinary
      // stage. Peeked rather than backtracked, so the two shapes stay legible.
      const name = matchStageOpen(line)!;
      if (lines[i + 1] === "parallel {") {
        const group = readParallel(lines, i, name);
        if (!group) {
          return null;
        }
        nodes.push(group.node);
        i = group.next;
        continue;
      }

      const read = readStage(lines, i);
      if (!read) {
        return null;
      }
      nodes.push({ kind: "stage", stage: read.stage });
      i = read.next;
      continue;
    }

    return null; // unknown construct (environment/options/post/matrix/...)
  }

  return { agent, nodes };
}

const matchStageOpen = (line: string): string | null => {
  const m = line.match(/^stage\s*\(\s*'(.*)'\s*\)\s*\{$/) ?? line.match(/^stage\s*\(\s*"(.*)"\s*\)\s*\{$/);
  return m ? unquote(m[1]) : null;
};

/**
 * One `stage(name) { [agent] steps { ... } }` starting at <c>lines[start]</c>.
 *
 * Returns null for anything the generator would not write - which is the whole contract of this
 * parser. Accepting more than can be regenerated is how an editor silently rewrites somebody's file.
 */
function readStage(lines: string[], start: number): { stage: PipelineStage; next: number } | null {
  const name = matchStageOpen(lines[start]);
  if (name === null) {
    return null;
  }
  let i = start + 1;

  // Optional, and only in the position the generator writes it: before `steps`.
  let agent: string | undefined;
  const label = lines[i]?.match(/^agent\s*\{\s*label\s+'(.*)'\s*\}$/);
  if (label) {
    agent = unquote(label[1]);
    i++;
  }

  if (lines[i] !== "steps {") {
    return null; // stage options/when/nested stages - beyond the visual model
  }
  i++;

  const steps: PipelineStep[] = [];
  let templateRef: string | undefined;
  while (i < lines.length && lines[i] !== "}") {
    const marker = lines[i].match(/^\/\/ shared:\s*(\S+)$/);
    if (marker) {
      templateRef = marker[1];
      i++;
      continue;
    }
    if (lines[i].startsWith("//")) {
      i++;
      continue;
    }
    if (lines[i].includes("{")) {
      return null; // nested block (script/dir/withEnv) - beyond the visual model
    }
    steps.push(classifyStep(lines[i]));
    i++;
  }
  i++; // steps closer
  if (lines[i] !== "}") {
    return null; // expected the stage closer right after steps
  }
  i++;

  const stage: PipelineStage = { name, steps };
  if (templateRef) stage.templateRef = templateRef;
  if (agent) stage.agent = agent;
  return { stage, next: i };
}

/**
 * A container stage whose whole body is `parallel { ... }`.
 *
 * A branch is read with {@link readStage}, so a branch containing its own `parallel` - or anything
 * else beyond the model - returns null there and takes the whole parse with it. Declarative forbids
 * nested parallel anyway; this refuses it rather than relying on Jenkins to.
 */
function readParallel(
  lines: string[],
  start: number,
  name: string,
): { node: PipelineNode; next: number } | null {
  let i = start + 2; // the stage opener and the `parallel {` after it

  let failFast = false;
  if (lines[i] === "failFast true") {
    failFast = true;
    i++;
  }

  const branches: PipelineStage[] = [];
  while (i < lines.length && lines[i] !== "}") {
    const read = readStage(lines, i);
    if (!read) {
      return null;
    }
    branches.push(read.stage);
    i = read.next;
  }
  i++; // parallel closer
  if (lines[i] !== "}") {
    return null; // expected the container's closer right after parallel
  }
  i++;

  if (branches.length === 0) {
    return null; // an empty parallel block is not something the editor can represent or Jenkins run
  }
  return { node: { kind: "parallel", name, failFast, branches }, next: i };
}

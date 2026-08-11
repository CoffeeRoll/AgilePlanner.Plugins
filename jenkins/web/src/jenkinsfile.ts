/**
 * A structured model of a declarative Jenkinsfile, with a generator and a best-effort
 * parser, powering the visual pipeline editor. The parser handles the canonical shape this
 * module generates (agent + stages of simple steps); anything fancier (environment blocks,
 * parallel, script blocks, multi-line strings) returns null and the editor falls back to
 * code-only editing rather than corrupting the file.
 */

import type { PipelineStep } from "@agileplanner/plugin-sdk";

/** Re-exported so this plugin's own files have one place to import pipeline shapes from. */
export type { PipelineStep };

export type StepType = PipelineStep["type"];

export interface PipelineStage {
  name: string;
  steps: PipelineStep[];
  /** Ref of the library stage this was inserted from (e.g. "ST-2"). Persisted in the
   * Jenkinsfile as a "// shared: ST-2" marker so the link survives round-trips. */
  templateRef?: string;
}

export interface PipelineModel {
  /** "any", "none", or a label expression. */
  agent: string;
  stages: PipelineStage[];
}

export const STEP_TYPES: { value: StepType; label: string; placeholder: string }[] = [
  { value: "sh", label: "Shell", placeholder: "make build" },
  { value: "echo", label: "Print", placeholder: "Building…" },
  { value: "checkout", label: "Checkout SCM", placeholder: "" },
  { value: "custom", label: "Custom", placeholder: "junit 'reports/**/*.xml'" },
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
  for (const stage of model.stages) {
    lines.push(`        stage(${quote(stage.name)}) {`);
    lines.push("            steps {");
    if (stage.templateRef) {
      lines.push(`                // shared: ${stage.templateRef}`);
    }
    for (const step of stage.steps) {
      const body =
        step.type === "checkout" ? "checkout scm"
        : step.type === "sh" ? `sh ${quote(step.text)}`
        : step.type === "echo" ? `echo ${quote(step.text)}`
        : step.text;
      lines.push(`                ${body}`);
    }
    lines.push("            }");
    lines.push("        }");
  }
  lines.push("    }");
  lines.push("}");
  return lines.join("\n");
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
  const stages: PipelineStage[] = [];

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

    const stage = line.match(/^stage\s*\(\s*'(.*)'\s*\)\s*\{$/) ?? line.match(/^stage\s*\(\s*"(.*)"\s*\)\s*\{$/);
    if (stage) {
      i++;
      if (lines[i] !== "steps {") {
        return null; // stage options/when/etc. - beyond the visual model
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
      stages.push(templateRef ? { name: unquote(stage[1]), steps, templateRef } : { name: unquote(stage[1]), steps });
      continue;
    }

    return null; // unknown construct (environment/options/post/parallel/...)
  }

  return { agent, stages };
}

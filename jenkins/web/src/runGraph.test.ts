import { describe, expect, it } from "vitest";
import { generateJenkinsfile } from "./jenkinsfile";
import { buildRunGraph, parseStageOutline, type GraphColumn } from "./runGraph";
import type { PipelineRun, PipelineRunStage, RunStatus } from "./endpoints";

const stage = (name: string, status: RunStatus = "Succeeded"): PipelineRunStage => ({
  id: `id-${name}-${status}`,
  name,
  status,
  durationMs: 1000,
  hasLog: true,
});

const run = (stages: PipelineRunStage[], over: Partial<PipelineRun> = {}): PipelineRun => ({
  number: 7,
  status: "Running",
  startedAt: "2026-08-15T10:00:00Z",
  durationMs: 5000,
  isLive: true,
  url: null,
  stages,
  ...over,
});

/** Flattens a graph to "name:status" per column, so assertions read like the picture. */
const shape = (columns: GraphColumn[]): string[] =>
  columns.map((c) =>
    c.kind === "stage"
      ? `${c.node.name}:${c.node.status}`
      : `[${c.nodes.map((n) => `${n.name}:${n.status}`).join(" | ")}]`,
  );

describe("parseStageOutline", () => {
  it("reads stage names in order", () => {
    const outline = parseStageOutline(`
pipeline {
    agent any
    stages {
        stage('Build') { steps { sh 'make' } }
        stage('Test') { steps { sh 'make test' } }
    }
}`);
    expect(outline?.columns).toEqual([
      { kind: "stage", stage: { name: "Build" } },
      { kind: "stage", stage: { name: "Test" } },
    ]);
  });

  it("groups a parallel block into one column", () => {
    const outline = parseStageOutline(`
pipeline {
    stages {
        stage('Build') { steps { sh 'make' } }
        stage('Verify') {
            parallel {
                stage('Unit') { steps { sh 'make unit' } }
                stage('Integration') { steps { sh 'make it' } }
            }
        }
        stage('Deploy') { steps { sh 'make deploy' } }
    }
}`);

    // The wrapping stage runs nothing itself: it LABELS the branches rather than preceding them.
    // Drawn as its own column it would sit there permanently pending, since no run ever reports it
    // as a stage of its own.
    expect(outline?.columns[1]).toEqual({
      kind: "parallel",
      label: "Verify",
      branches: [{ name: "Unit" }, { name: "Integration" }],
    });
    expect(outline?.columns.map((c) => c.kind)).toEqual(["stage", "parallel", "stage"]);
  });

  it("reads constructs the ROUND-TRIP parser refuses", () => {
    // The editor's parser returns null here (environment blocks are beyond its model) and drops to
    // code-only editing. Drawing has no such constraint - it never writes the file back.
    const outline = parseStageOutline(`
pipeline {
    environment { FOO = 'bar' }
    stages {
        stage('Build') { steps { sh 'make' } }
    }
    post { always { echo 'done' } }
}`);
    expect(outline?.columns).toEqual([{ kind: "stage", stage: { name: "Build" } }]);
  });

  it("returns null when there is nothing to draw", () => {
    expect(parseStageOutline("")).toBeNull();
    expect(parseStageOutline("this is not a Jenkinsfile")).toBeNull();
  });
});

describe("buildRunGraph", () => {
  const outline = parseStageOutline(`
pipeline {
    stages {
        stage('Build') { steps { sh 'a' } }
        stage('Test') { steps { sh 'b' } }
        stage('Deploy') { steps { sh 'c' } }
    }
}`);

  it("shows the whole pipeline before anything has run", () => {
    // The case the old strip could not render at all: no run, so nothing was drawn.
    const graph = buildRunGraph({ outline, run: null });

    expect(shape(graph.columns)).toEqual(["Build:Pending", "Test:Pending", "Deploy:Pending"]);
    expect(graph.definitionApplied).toBe(true);
  });

  it("shows stages the run has not reached as pending", () => {
    const graph = buildRunGraph({
      outline,
      run: run([stage("Build"), stage("Test", "Running")]),
    });

    expect(shape(graph.columns)).toEqual(["Build:Succeeded", "Test:Running", "Deploy:Pending"]);
  });

  it("keeps run stages the definition does not have", () => {
    // A shared library, a post step, or a definition that has drifted. The run is the record of
    // what happened and is never edited to fit the drawing.
    const graph = buildRunGraph({
      outline,
      run: run([stage("Build"), stage("Test"), stage("Deploy"), stage("Declarative: Post Actions")]),
    });

    expect(shape(graph.columns)).toEqual([
      "Build:Succeeded",
      "Test:Succeeded",
      "Deploy:Succeeded",
      "Declarative: Post Actions:Succeeded",
    ]);
  });

  it("binds repeated names to different run stages, in order", () => {
    // Two stages called "Test" must not both show the first one's result.
    const repeated = parseStageOutline(`
pipeline {
    stages {
        stage('Test') { steps { sh 'a' } }
        stage('Build') { steps { sh 'b' } }
        stage('Test') { steps { sh 'c' } }
    }
}`);

    const graph = buildRunGraph({
      outline: repeated,
      run: run([stage("Test", "Succeeded"), stage("Build"), stage("Test", "Failed")]),
    });

    expect(shape(graph.columns)).toEqual(["Test:Succeeded", "Build:Succeeded", "Test:Failed"]);
  });

  it("matches parallel branches regardless of the order they finished in", () => {
    const parallel = parseStageOutline(`
pipeline {
    stages {
        stage('Build') { steps { sh 'a' } }
        stage('Verify') {
            parallel {
                stage('Unit') { steps { sh 'u' } }
                stage('Integration') { steps { sh 'i' } }
            }
        }
    }
}`);

    // Integration finished first, which says nothing about how they are drawn.
    const graph = buildRunGraph({
      outline: parallel,
      run: run([stage("Build"), stage("Integration", "Succeeded"), stage("Unit", "Running")]),
    });

    expect(shape(graph.columns)).toEqual(["Build:Succeeded", "[Unit:Running | Integration:Succeeded]"]);
  });

  it("falls back to the run alone when the definition was edited after it started", () => {
    // The skeleton would otherwise describe a pipeline this build never had.
    const graph = buildRunGraph({
      outline,
      run: run([stage("Build")], { startedAt: "2026-08-15T10:00:00Z" }),
      definitionUpdatedAt: "2026-08-15T10:05:00Z",
    });

    expect(shape(graph.columns)).toEqual(["Build:Succeeded"]);
    expect(graph.definitionApplied).toBe(false);
    expect(graph.note).toContain("edited after the run started");
  });

  it("uses the definition when it was saved BEFORE the run started", () => {
    const graph = buildRunGraph({
      outline,
      run: run([stage("Build")], { startedAt: "2026-08-15T10:00:00Z" }),
      definitionUpdatedAt: "2026-08-15T09:00:00Z",
    });

    expect(graph.definitionApplied).toBe(true);
    expect(shape(graph.columns)).toHaveLength(3);
  });

  it("falls back to the run alone when the definition cannot be read", () => {
    const graph = buildRunGraph({ outline: null, run: run([stage("Build")]) });

    expect(shape(graph.columns)).toEqual(["Build:Succeeded"]);
    expect(graph.definitionApplied).toBe(false);
    expect(graph.note).toBeUndefined(); // nothing went wrong; there was just nothing to parse
  });

  it("renders nothing at all only when there is neither a run nor a definition", () => {
    expect(buildRunGraph({ outline: null, run: null }).columns).toEqual([]);
  });
});

/**
 * The editor's generator and the run graph's reader are two separate parsers by design - one is
 * strict because it writes, one is lenient because it only draws. They still have to agree about
 * what a parallel group looks like, and nothing else pins that.
 */
describe("what the editor generates is what the graph draws", () => {
  it("draws a generated group as one parallel column labelled by its container", () => {
    const definition = generateJenkinsfile({
      agent: "any",
      nodes: [
        { kind: "stage", stage: { name: "Build", steps: [{ type: "sh", text: "make" }] } },
        {
          kind: "parallel",
          name: "Verify",
          failFast: true,
          branches: [
            { name: "Unit tests", steps: [{ type: "sh", text: "make test" }], agent: "linux" },
            { name: "Lint", steps: [{ type: "sh", text: "make lint" }] },
          ],
        },
      ],
    });

    const outline = parseStageOutline(definition);

    expect(outline).not.toBeNull();
    expect(outline!.columns).toHaveLength(2);
    expect(outline!.columns[0]).toEqual({ kind: "stage", stage: { name: "Build" } });
    // The container labels the group rather than becoming a column of its own: it runs nothing, so
    // drawn separately it sat permanently pending.
    expect(outline!.columns[1]).toEqual({
      kind: "parallel",
      label: "Verify",
      branches: [{ name: "Unit tests" }, { name: "Lint" }],
    });
  });
});

/**
 * What Jenkins actually reports for a parallel build.
 *
 * The open question in the spec - whether wfapi describes branches as stages, as one stage, or not
 * at all - is answered by a real run: it reports BOTH the container and the branches. The container
 * has no column of its own (it labels the group), so nothing matched it and the "stages the run has
 * that the definition does not" rule appended it at the end. The result looked like an extra stage
 * running after everything else, out of order.
 */
describe("the container stage a run reports", () => {
  const outline = parseStageOutline(`
pipeline {
    agent any
    stages {
        stage('Build') { steps { sh 'make' } }
        stage('Verify') {
            parallel {
                stage('Unit') { steps { sh 'make test' } }
                stage('Lint') { steps { sh 'make lint' } }
            }
        }
        stage('Deploy') { steps { sh 'make deploy' } }
    }
}`);

  it("is not drawn as an extra stage at the end", () => {
    const graph = buildRunGraph({
      outline,
      run: run([
        stage("Build"),
        stage("Verify"), // the container - reported, but it is the group's label, not a column
        stage("Unit"),
        stage("Lint"),
        stage("Deploy"),
      ]),
    });

    expect(shape(graph.columns)).toEqual([
      "Build:Succeeded",
      "[Unit:Succeeded | Lint:Succeeded]",
      "Deploy:Succeeded",
    ]);
  });

  it("still appends a run stage the definition genuinely does not have", () => {
    // The append rule exists for a reason - a post step, a stage from a shared library, a drifted
    // definition - so suppressing the container must not suppress everything else.
    const graph = buildRunGraph({
      outline,
      run: run([
        stage("Build"), stage("Verify"), stage("Unit"), stage("Lint"), stage("Deploy"),
        stage("Notify"),
      ]),
    });

    expect(shape(graph.columns)).toEqual([
      "Build:Succeeded",
      "[Unit:Succeeded | Lint:Succeeded]",
      "Deploy:Succeeded",
      "Notify:Succeeded",
    ]);
  });
});

/**
 * The whole path, in one test: what the editor writes, what Jenkins reports back, what gets drawn.
 *
 * Reported as "the parallel stage shows AFTER the final stage". Worth pinning end to end rather than
 * in pieces, because the two halves were each correct alone and only wrong together.
 */
describe("a middle group stays in the middle", () => {
  it("draws generated definition + reported run in pipeline order", () => {
    const definition = generateJenkinsfile({
      agent: "any",
      nodes: [
        { kind: "stage", stage: { name: "Build", steps: [{ type: "sh", text: "make" }] } },
        {
          kind: "parallel",
          name: "Verify",
          failFast: false,
          branches: [
            { name: "Unit", steps: [{ type: "sh", text: "make test" }] },
            { name: "Lint", steps: [{ type: "sh", text: "make lint" }] },
          ],
        },
        { kind: "stage", stage: { name: "Deploy", steps: [{ type: "sh", text: "make deploy" }] } },
      ],
    });

    // The order wfapi actually returns: the container sits with its branches in one flat list.
    const graph = buildRunGraph({
      outline: parseStageOutline(definition),
      run: run([
        stage("Build"),
        stage("Verify"),
        stage("Unit"),
        stage("Lint"),
        stage("Deploy"),
      ]),
    });

    expect(shape(graph.columns)).toEqual([
      "Build:Succeeded",
      "[Unit:Succeeded | Lint:Succeeded]",
      "Deploy:Succeeded",
    ]);
  });
});

import { describe, expect, it } from "vitest";
import {
  generateJenkinsfile,
  parseJenkinsfile,
  leafStages,
  parseStepsJson,
  stepsKey,
  type PipelineModel,
} from "./jenkinsfile";

/**
 * The visual pipeline editor's core invariant: everything it generates must parse back to
 * the same model (otherwise switching Visual <-> Code corrupts pipelines), and anything it
 * can't represent must return null (code-only editing) rather than a lossy model.
 */
describe("jenkinsfile round-trip", () => {
  const model: PipelineModel = {
    agent: "any",
    nodes: [
      { kind: "stage", stage: { name: "Build", steps: [{ type: "checkout", text: "" }, { type: "sh", text: "make build" }] } },
      { kind: "stage", stage: { name: "Test", steps: [{ type: "echo", text: "testing..." }, { type: "custom", text: "junit 'reports/**/*.xml'" }] } },
    ],
  };

  it("parses its own output back to the same model", () => {
    expect(parseJenkinsfile(generateJenkinsfile(model))).toEqual(model);
  });

  it("round-trips agent labels", () => {
    const labeled: PipelineModel = { agent: "linux && docker", nodes: [{ kind: "stage", stage: { name: "S", steps: [] } }] };
    expect(parseJenkinsfile(generateJenkinsfile(labeled))).toEqual(labeled);
  });

  it("round-trips quotes and backslashes in step text", () => {
    const tricky: PipelineModel = {
      agent: "none",
      nodes: [{ kind: "stage", stage: { name: "It's tricky", steps: [{ type: "sh", text: "echo 'hi' \\ there" }] } }],
    };
    expect(parseJenkinsfile(generateJenkinsfile(tricky))).toEqual(tricky);
  });

  it("round-trips the shared-stage library marker", () => {
    const shared: PipelineModel = {
      agent: "any",
      nodes: [{ kind: "stage", stage: { name: "Build", steps: [{ type: "sh", text: "make" }], templateRef: "ST-2" } }],
    };
    expect(parseJenkinsfile(generateJenkinsfile(shared))).toEqual(shared);
  });

  it("round-trips the git-clone step inserted by the Gitea plugin", () => {
    const clone: PipelineModel = {
      agent: "any",
      nodes: [
        {
          kind: "stage",
          stage: {
            name: "Checkout",
            steps: [{ type: "custom", text: "git url: 'http://gitea.dev.internal:3000/o/r.git', branch: 'main'" }],
          },
        },
      ],
    };
    expect(parseJenkinsfile(generateJenkinsfile(clone))).toEqual(clone);
  });

  it("refuses constructs beyond the visual model instead of mangling them", () => {
    expect(parseJenkinsfile("pipeline {\n  agent any\n  stages {\n    stage('S') {\n      steps {\n        script { echo 'x' }\n      }\n    }\n  }\n}")).toBeNull();
    expect(parseJenkinsfile("not a jenkinsfile")).toBeNull();
    // environment/options blocks are beyond the model.
    expect(parseJenkinsfile("pipeline {\n  agent any\n  environment { X = '1' }\n}")).toBeNull();
  });

  it("tolerates leading comments and CRLF", () => {
    const text = "// generated\r\n" + generateJenkinsfile(model).replace(/\n/g, "\r\n");
    expect(parseJenkinsfile(text)).toEqual(model);
  });
});

/**
 * Parallel groups (Specs/PipelineEditor.md, "Authoring parallel stages").
 *
 * The round-trip property is the same one as above and matters more here, because a group is the
 * first construct in this model that nests.
 */
describe("parallel groups", () => {
  const grouped: PipelineModel = {
    agent: "any",
    nodes: [
      { kind: "stage", stage: { name: "Build", steps: [{ type: "sh", text: "make" }] } },
      {
        kind: "parallel",
        name: "Verify",
        failFast: true,
        branches: [
          { name: "Unit tests", steps: [{ type: "sh", text: "make test" }], agent: "linux" },
          { name: "Lint", steps: [{ type: "sh", text: "make lint" }], templateRef: "ST-4" },
        ],
      },
      { kind: "stage", stage: { name: "Deploy", steps: [{ type: "sh", text: "make deploy" }] } },
    ],
  };

  it("parses its own output back to the same model", () => {
    expect(parseJenkinsfile(generateJenkinsfile(grouped))).toEqual(grouped);
  });

  it("generates the declarative shape Jenkins expects", () => {
    const text = generateJenkinsfile(grouped);
    // The container's whole body is the parallel block: a stage has steps OR parallel, never both.
    expect(text).toContain("stage('Verify') {\n            parallel {");
    expect(text).toContain("failFast true");
    expect(text).toContain("agent { label 'linux' }");
  });

  it("omits failFast and per-branch agent when they are not set", () => {
    const plain: PipelineModel = {
      agent: "any",
      nodes: [{
        kind: "parallel",
        name: "Verify",
        failFast: false,
        branches: [{ name: "A", steps: [] }, { name: "B", steps: [] }],
      }],
    };
    const text = generateJenkinsfile(plain);
    expect(text).not.toContain("failFast");
    expect(text).not.toContain("agent { label");
    expect(parseJenkinsfile(text)).toEqual(plain);
  });

  it("keeps the library marker working inside a branch", () => {
    const parsed = parseJenkinsfile(generateJenkinsfile(grouped))!;
    const group = parsed.nodes[1];
    expect(group.kind).toBe("parallel");
    if (group.kind === "parallel") {
      expect(group.branches[1].templateRef).toBe("ST-4");
    }
  });

  /**
   * Wraps a branch body in the canonical shape, so the ONLY unusual thing about the result is what
   * the caller put inside the branch.
   *
   * Written this way deliberately: a compact `stage('X') { steps { sh 'x' } }` is rejected by this
   * parser whatever it is nested in, so a test built from one passes even if nesting were accepted.
   * It would be testing the one-line form, not the nesting.
   */
  const withBranchBody = (body: string[]) =>
    [
      "pipeline {",
      "    agent any",
      "",
      "    stages {",
      "        stage('Outer') {",
      "            parallel {",
      "                stage('Branch') {",
      ...body,
      "                }",
      "            }",
      "        }",
      "    }",
      "}",
    ].join("\n");

  it("accepts an ordinary branch - the control for the two refusals below", () => {
    // Establishes that the wrapper itself parses, so a null from the next two tests can only be
    // caused by what is nested inside the branch.
    const ordinary = withBranchBody([
      "                    steps {",
      "                        sh 'x'",
      "                    }",
    ]);
    expect(parseJenkinsfile(ordinary)).not.toBeNull();
  });

  it("refuses a branch that contains its own parallel", () => {
    // Declarative forbids nesting; this refuses it rather than relying on Jenkins to.
    expect(parseJenkinsfile(withBranchBody([
      "                    parallel {",
      "                        stage('X') {",
      "                            steps {",
      "                                sh 'x'",
      "                            }",
      "                        }",
      "                    }",
    ]))).toBeNull();
  });

  it("refuses sequential stages nested inside a branch", () => {
    // Legal declarative, deliberately outside this model - so it falls to code-only rather than
    // being silently flattened.
    expect(parseJenkinsfile(withBranchBody([
      "                    stages {",
      "                        stage('X') {",
      "                            steps {",
      "                                sh 'x'",
      "                            }",
      "                        }",
      "                    }",
    ]))).toBeNull();
  });

  it("refuses an empty parallel block", () => {
    const empty = "pipeline {\n  agent any\n  stages {\n    stage('V') {\n      parallel {\n      }\n    }\n  }\n}";
    expect(parseJenkinsfile(empty)).toBeNull();
  });
});

/**
 * A pipeline with no groups must generate EXACTLY what it generated before groups existed.
 *
 * Definitions are stored as text and compared for staleness, so a change in whitespace or ordering
 * would mark every pipeline edited and suppress every run-graph skeleton once. That failure is
 * invisible in behaviour, which is why it is pinned to a literal rather than a round-trip.
 */
describe("output stability", () => {
  it("writes a group-free pipeline byte for byte as before", () => {
    const model: PipelineModel = {
      agent: "any",
      nodes: [
        { kind: "stage", stage: { name: "Build", steps: [{ type: "checkout", text: "" }, { type: "sh", text: "make build" }] } },
        { kind: "stage", stage: { name: "Test", steps: [{ type: "sh", text: "make test" }], templateRef: "ST-2" } },
      ],
    };

    expect(generateJenkinsfile(model)).toBe(
      [
        "pipeline {",
        "    agent any",
        "",
        "    stages {",
        "        stage('Build') {",
        "            steps {",
        "                checkout scm",
        "                sh 'make build'",
        "            }",
        "        }",
        "        stage('Test') {",
        "            steps {",
        "                // shared: ST-2",
        "                sh 'make test'",
        "            }",
        "        }",
        "    }",
        "}",
      ].join("\n"),
    );
  });
});

describe("leafStages", () => {
  it("counts branches and never the container", () => {
    const model: PipelineModel = {
      agent: "any",
      nodes: [
        { kind: "stage", stage: { name: "Build", steps: [] } },
        { kind: "parallel", name: "Verify", failFast: false, branches: [
          { name: "Unit", steps: [] }, { name: "Lint", steps: [] },
        ] },
        { kind: "stage", stage: { name: "Deploy", steps: [] } },
      ],
    };
    expect(leafStages(model).map((s) => s.name)).toEqual(["Build", "Unit", "Lint", "Deploy"]);
  });
});

describe("stage library helpers", () => {
  it("parses steps json defensively", () => {
    expect(parseStepsJson('[{"type":"sh","text":"make"}]')).toEqual([{ type: "sh", text: "make" }]);
    expect(parseStepsJson("not json")).toEqual([]);
    expect(parseStepsJson('{"type":"sh"}')).toEqual([]); // not an array
  });

  it("stepsKey is order- and content-sensitive", () => {
    const a = [{ type: "sh" as const, text: "make" }];
    const b = [{ type: "sh" as const, text: "make test" }];
    expect(stepsKey(a)).toBe(stepsKey([...a]));
    expect(stepsKey(a)).not.toBe(stepsKey(b));
  });
});

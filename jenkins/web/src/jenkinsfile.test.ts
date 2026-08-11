import { describe, expect, it } from "vitest";
import {
  generateJenkinsfile,
  parseJenkinsfile,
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
    stages: [
      { name: "Build", steps: [{ type: "checkout", text: "" }, { type: "sh", text: "make build" }] },
      { name: "Test", steps: [{ type: "echo", text: "testing…" }, { type: "custom", text: "junit 'reports/**/*.xml'" }] },
    ],
  };

  it("parses its own output back to the same model", () => {
    expect(parseJenkinsfile(generateJenkinsfile(model))).toEqual(model);
  });

  it("round-trips agent labels", () => {
    const labeled: PipelineModel = { agent: "linux && docker", stages: [{ name: "S", steps: [] }] };
    expect(parseJenkinsfile(generateJenkinsfile(labeled))).toEqual(labeled);
  });

  it("round-trips quotes and backslashes in step text", () => {
    const tricky: PipelineModel = {
      agent: "none",
      stages: [{ name: "It's tricky", steps: [{ type: "sh", text: "echo 'hi' \\ there" }] }],
    };
    expect(parseJenkinsfile(generateJenkinsfile(tricky))).toEqual(tricky);
  });

  it("round-trips the shared-stage library marker", () => {
    const shared: PipelineModel = {
      agent: "any",
      stages: [{ name: "Build", steps: [{ type: "sh", text: "make" }], templateRef: "ST-2" }],
    };
    expect(parseJenkinsfile(generateJenkinsfile(shared))).toEqual(shared);
  });

  it("round-trips the git-clone step inserted by the Gitea plugin", () => {
    const clone: PipelineModel = {
      agent: "any",
      stages: [
        {
          name: "Checkout",
          steps: [{ type: "custom", text: "git url: 'http://gitea.dev.internal:3000/o/r.git', branch: 'main'" }],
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

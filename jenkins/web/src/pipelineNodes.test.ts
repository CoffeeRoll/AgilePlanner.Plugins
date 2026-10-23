import { describe, expect, it } from "vitest";
import type { PipelineModel, PipelineStage } from "./jenkinsfile";
import {
  addBranch,
  addGroup,
  canGroup,
  nextGroupName,
  deleteBranch,
  duplicateBranchNames,
  group,
  moveBranchOut,
  moveIntoGroup,
  ungroup,
  ungroupOrder,
} from "./pipelineNodes";

const stage = (name: string): PipelineStage => ({ name, steps: [] });

/** The names the editor gives new groups and branches, in English. */
const NAMES = { group: (n: number) => `Group ${n}`, branch: (n: number) => `Branch ${n}` };

const model = (...names: string[]): PipelineModel => ({
  agent: "any",
  nodes: names.map((name) => ({ kind: "stage", stage: stage(name) })),
});

/** Node names in order, with a group written as [a|b] so ordering is readable in a failure. */
const shape = (m: PipelineModel): string =>
  m.nodes
    .map((n) => (n.kind === "stage" ? n.stage.name : `[${n.branches.map((b) => b.name).join("|")}]`))
    .join(", ");

describe("grouping", () => {
  it("wraps adjacent stages at the position of the first", () => {
    const grouped = group(model("Build", "Unit", "Lint", "Deploy"), [1, 2], NAMES);
    expect(shape(grouped)).toBe("Build, [Unit|Lint], Deploy");
  });

  it("refuses a non-adjacent selection rather than reordering to make it work", () => {
    // The decision recorded in the spec: nothing is reordered on the user's behalf, because it
    // changes what runs when.
    const m = model("Build", "Unit", "Lint", "Deploy");
    const verdict = canGroup(m, [1, 3]);
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) {
      expect(verdict.reason).toEqual({ key: "editor.group.notAdjacent", values: { first: 2, last: 4, next: 3 } });
    }
    expect(shape(group(m, [1, 3], NAMES))).toBe("Build, Unit, Lint, Deploy");
  });

  it("refuses a selection of fewer than two", () => {
    expect(canGroup(model("A", "B"), [0]).ok).toBe(false);
  });

  it("refuses to nest a group inside a group", () => {
    // Declarative forbids it, and the union cannot express it - this is the UI-level refusal.
    const nested = group(model("A", "B", "C"), [0, 1], NAMES);
    expect(canGroup(nested, [0, 1]).ok).toBe(false);
  });

  it("takes the selection in pipeline order, not click order", () => {
    expect(shape(group(model("A", "B", "C"), [2, 1], NAMES))).toBe("A, [B|C]");
  });
});

describe("ungrouping", () => {
  it("replaces the group with its branches in the order shown", () => {
    const grouped = group(model("Build", "Unit", "Lint", "Deploy"), [1, 2], NAMES);
    expect(shape(ungroup(grouped, 1))).toBe("Build, Unit, Lint, Deploy");
  });

  it("states the order it is about to invent", () => {
    // The confirmation has to name this, because parallel has no order and sequence does.
    const grouped = group(model("Build", "Unit", "Lint"), [1, 2], NAMES);
    expect(ungroupOrder(grouped, 1)).toEqual(["Unit", "Lint"]);
  });
});

describe("branches", () => {
  it("collapses the group to a plain stage when only one branch would remain", () => {
    // An empty or one-branch parallel is not something Jenkins runs meaningfully; a one-branch
    // group is a stage with extra words, so deleting down to it converts rather than lingers.
    const grouped = group(model("Build", "Unit", "Lint"), [1, 2], NAMES);
    expect(shape(deleteBranch(grouped, 1, 1))).toBe("Build, Unit");
  });

  it("removes the group entirely when its last branch goes", () => {
    const grouped = group(model("Unit", "Lint"), [0, 1], NAMES);
    const oneLeft = deleteBranch(grouped, 0, 1); // now a plain stage
    expect(shape(oneLeft)).toBe("Unit");
  });

  it("unnests a branch AFTER the group, never before", () => {
    // A branch being pulled out usually depended on something earlier; later is the safe default.
    const grouped = group(model("Build", "Unit", "Lint", "E2E"), [1, 2, 3], NAMES);
    expect(shape(moveBranchOut(grouped, 1, 0))).toBe("Build, [Lint|E2E], Unit");
  });

  it("unnests correctly even when doing so collapses the group", () => {
    const grouped = group(model("Build", "Unit", "Lint"), [1, 2], NAMES);
    expect(shape(moveBranchOut(grouped, 1, 0))).toBe("Build, Lint, Unit");
  });

  it("takes in a neighbouring stage from either side", () => {
    // Build(0), [Unit|Lint](1), Deploy(2)
    const grouped = group(model("Build", "Unit", "Lint", "Deploy"), [1, 2], NAMES);
    expect(shape(moveIntoGroup(grouped, 2, 1))).toBe("Build, [Unit|Lint|Deploy]");
    expect(shape(moveIntoGroup(grouped, 0, 1))).toBe("[Unit|Lint|Build], Deploy");
  });

  it("refuses a stage that is not a neighbour", () => {
    // Build(0), Prep(1), [Unit|Lint](2), Deploy(3). Pulling Build in would move Prep across the
    // group and change what runs when - the same reason grouping requires adjacency.
    const grouped = group(model("Build", "Prep", "Unit", "Lint", "Deploy"), [2, 3], NAMES);
    expect(shape(grouped)).toBe("Build, Prep, [Unit|Lint], Deploy");
    expect(shape(moveIntoGroup(grouped, 0, 2))).toBe("Build, Prep, [Unit|Lint], Deploy");
  });

  it("adds a branch to the end", () => {
    const grouped = group(model("Unit", "Lint"), [0, 1], NAMES);
    expect(shape(addBranch(grouped, 0, stage("E2E")))).toBe("[Unit|Lint|E2E]");
  });

  it("starts a new group with two branches", () => {
    expect(shape(addGroup(model("Build"), NAMES))).toBe("Build, [Branch 1|Branch 2]");
  });
});

describe("default group names", () => {
  it("numbers groups the way the editor numbers stages and branches", () => {
    expect(nextGroupName(model("Build", "Test"), NAMES)).toBe("Group 1");
    expect(shape(addGroup(model("Build"), NAMES))).toBe("Build, [Branch 1|Branch 2]");
  });

  it("names a wrapped selection rather than leaving it blank", () => {
    // An unnamed group generates stage(''), which is not a pipeline Jenkins will run.
    const grouped = group(model("Build", "Unit", "Lint"), [1, 2], NAMES);
    const node = grouped.nodes[1];
    expect(node.kind).toBe("parallel");
    if (node.kind === "parallel") {
      expect(node.name).toBe("Group 1");
    }
  });

  it("skips a number that is already taken instead of counting groups", () => {
    // `Stage ${length + 1}` produces a duplicate after a delete. A duplicate matters more for a
    // group: the name lands on the container stage, and the run graph matches by name.
    const withGroupOne = group(model("A", "B", "C"), [0, 1], NAMES); // -> "Group 1"
    expect(nextGroupName(withGroupOne, NAMES)).toBe("Group 2");

    // Including when the clash is with an ordinary stage somebody named by hand.
    expect(nextGroupName(model("Group 1", "Group 2", "X"), NAMES)).toBe("Group 3");
  });

  it("ignores case and surrounding space when deciding what is taken", () => {
    expect(nextGroupName(model("  group 1  "), NAMES)).toBe("Group 2");
  });
});

describe("validation", () => {
  it("finds duplicate branch names, ignoring case and surrounding space", () => {
    // Jenkins keys branches by name and the run graph attaches state by name, so a duplicate is
    // ambiguous in both places.
    expect(duplicateBranchNames([stage("Unit"), stage(" unit "), stage("Lint")])).toEqual(["unit"]);
    expect(duplicateBranchNames([stage("Unit"), stage("Lint")])).toEqual([]);
  });

  it("does not report unnamed branches as duplicates of each other", () => {
    expect(duplicateBranchNames([stage(""), stage("")])).toEqual([]);
  });
});

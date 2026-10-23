/**
 * Operations on a pipeline's node list: grouping stages to run in parallel, and everything that
 * follows from it (Specs/PipelineEditor.md, "Authoring parallel stages").
 *
 * Pure and separate from the editor component, because every interesting case here is a question
 * about a list - what is adjacent, what happens to the last branch, what order an ungroup invents -
 * and none of them need a browser to reproduce.
 *
 * The rule that shapes all of it: **nothing is ever reordered on the user's behalf.** Every
 * operation either preserves the order it was given or refuses.
 */

import type { PipelineModel, PipelineNode, PipelineStage } from "./jenkinsfile";

const replaceAt = <T,>(list: T[], index: number, value: T): T[] =>
  list.map((item, i) => (i === index ? value : item));

/** Moves an item within a list. Shared with the editor's step and stage reordering. */
export function moved<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

/** Why a selection cannot be grouped: a catalog key, and the positions its sentence names. */
export interface GroupRefusal {
  key: string;
  values?: Record<string, number>;
}

/**
 * How a new group and its new branches are named. The editor passes them in the reader's
 * language; once made, they are stage names in the Jenkinsfile like any other.
 */
export interface DefaultNames {
  group: (n: number) => string;
  branch: (n: number) => string;
}

/**
 * Whether the selected positions can become one parallel group, and why not when they cannot.
 *
 * Adjacency is required because a group occupies ONE position in the sequence: grouping 1 and 3
 * would move 3 ahead of 2 and change what runs when. Refusing is the whole point - the alternative
 * is reordering somebody's pipeline to make a gesture work.
 */
export function canGroup(
  model: PipelineModel,
  indices: number[],
): { ok: true } | { ok: false; reason: GroupRefusal } {
  const sorted = [...indices].sort((a, b) => a - b);
  if (sorted.length < 2) {
    return { ok: false, reason: { key: "editor.group.tooFew" } };
  }
  if (sorted.some((i) => model.nodes[i]?.kind !== "stage")) {
    return { ok: false, reason: { key: "editor.group.nested" } };
  }
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] !== sorted[i - 1] + 1) {
      const last = sorted[sorted.length - 1] + 1;
      return {
        ok: false,
        reason: { key: "editor.group.notAdjacent", values: { first: sorted[0] + 1, last, next: sorted[0] + 2 } },
      };
    }
  }
  return { ok: true };
}

/**
 * Every name already used in this pipeline, compared the way a person would read them.
 *
 * Container names count: a group's name IS a stage name in the generated file, and the run graph
 * attaches state by matching those names.
 */
function takenNames(model: PipelineModel): Set<string> {
  const names = model.nodes.flatMap((node) =>
    node.kind === "stage"
      ? [node.stage.name]
      : [node.name, ...node.branches.map((b) => b.name)]);
  return new Set(names.map((name) => name.trim().toLowerCase()).filter((name) => name.length > 0));
}

/**
 * A default name for a new group: "Group 1", "Group 2", and so on, in the reader's words.
 *
 * Matches the editor's existing "Stage N" and "Branch N", and skips any number already in use
 * rather than counting groups. Counting is what makes `Stage ${length + 1}` produce a duplicate
 * after a delete, and a duplicate matters more here: this name ends up on the container stage, and
 * two containers with one name are ambiguous to the run graph, which matches by name.
 */
export function nextGroupName(model: PipelineModel, names: DefaultNames): string {
  const taken = takenNames(model);
  for (let n = 1; ; n++) {
    const candidate = names.group(n);
    if (!taken.has(candidate.toLowerCase())) {
      return candidate;
    }
  }
}

/**
 * Wraps adjacent stages in a parallel group, at the position of the first.
 *
 * The container needs a name because declarative requires one, and it gets a real default rather
 * than an empty string - an unnamed group generates `stage('')`, which is not a pipeline Jenkins
 * will run. The name is computed from the model BEFORE the wrap, which is correct: the stages being
 * wrapped keep their names as branches, so they are still taken.
 */
export function group(
  model: PipelineModel,
  indices: number[],
  names: DefaultNames,
): PipelineModel {
  if (!canGroup(model, indices).ok) return model;

  const sorted = [...indices].sort((a, b) => a - b);
  const first = sorted[0];
  const branches = sorted.map((i) => (model.nodes[i] as { kind: "stage"; stage: PipelineStage }).stage);
  const groupNode: PipelineNode = { kind: "parallel", name: nextGroupName(model, names), failFast: false, branches };

  const nodes = model.nodes.filter((_, i) => !sorted.includes(i));
  nodes.splice(first, 0, groupNode);
  return { ...model, nodes };
}

/**
 * Replaces a group with its branches, in the order they are listed.
 *
 * The one lossy direction: parallel has no order and sequence does, so this invents information.
 * The caller is expected to have said so first - see {@link ungroupOrder}.
 */
export function ungroup(model: PipelineModel, index: number): PipelineModel {
  const node = model.nodes[index];
  if (node?.kind !== "parallel") return model;

  const nodes = [...model.nodes];
  nodes.splice(index, 1, ...node.branches.map((stage): PipelineNode => ({ kind: "stage", stage })));
  return { ...model, nodes };
}

/** The order an ungroup would produce, for the confirmation that has to state it. */
export function ungroupOrder(model: PipelineModel, index: number): string[] {
  const node = model.nodes[index];
  return node?.kind === "parallel" ? node.branches.map((b) => b.name) : [];
}

/** A new group with two empty branches - one branch is a sequential stage with extra words. */
export function addGroup(model: PipelineModel, names: DefaultNames): PipelineModel {
  const node: PipelineNode = {
    kind: "parallel",
    name: nextGroupName(model, names),
    failFast: false,
    branches: [
      { name: names.branch(1), steps: [{ type: "sh", text: "" }] },
      { name: names.branch(2), steps: [{ type: "sh", text: "" }] },
    ],
  };
  return { ...model, nodes: [...model.nodes, node] };
}

export function setGroup(
  model: PipelineModel,
  index: number,
  change: Partial<Omit<Extract<PipelineNode, { kind: "parallel" }>, "kind">>,
): PipelineModel {
  const node = model.nodes[index];
  if (node?.kind !== "parallel") return model;
  return { ...model, nodes: replaceAt(model.nodes, index, { ...node, ...change }) };
}

export function addBranch(model: PipelineModel, index: number, branch: PipelineStage): PipelineModel {
  const node = model.nodes[index];
  if (node?.kind !== "parallel") return model;
  return setGroup(model, index, { branches: [...node.branches, branch] });
}

export function setBranch(
  model: PipelineModel,
  index: number,
  branchIndex: number,
  stage: PipelineStage,
): PipelineModel {
  const node = model.nodes[index];
  if (node?.kind !== "parallel") return model;
  return setGroup(model, index, { branches: replaceAt(node.branches, branchIndex, stage) });
}

export function moveBranch(
  model: PipelineModel,
  index: number,
  from: number,
  to: number,
): PipelineModel {
  const node = model.nodes[index];
  if (node?.kind !== "parallel") return model;
  return setGroup(model, index, { branches: moved(node.branches, from, to) });
}

/**
 * Removes a branch. When it was the last but one, the group becomes an ordinary stage.
 *
 * An empty `parallel {}` is something Jenkins rejects and the editor cannot represent, so the
 * collapse is not a convenience - it is the only valid answer to deleting the second-to-last branch.
 */
export function deleteBranch(model: PipelineModel, index: number, branchIndex: number): PipelineModel {
  const node = model.nodes[index];
  if (node?.kind !== "parallel") return model;

  const branches = node.branches.filter((_, i) => i !== branchIndex);
  if (branches.length === 0) {
    return { ...model, nodes: model.nodes.filter((_, i) => i !== index) };
  }
  if (branches.length === 1) {
    return {
      ...model,
      nodes: replaceAt(model.nodes, index, { kind: "stage", stage: branches[0] }),
    };
  }
  return setGroup(model, index, { branches });
}

/**
 * Unnests one branch, placing it immediately AFTER the group.
 *
 * After rather than before: a branch being pulled out of a group usually depended on something
 * earlier, and the safe default when the editor has to choose is later, not sooner.
 */
export function moveBranchOut(model: PipelineModel, index: number, branchIndex: number): PipelineModel {
  const node = model.nodes[index];
  if (node?.kind !== "parallel") return model;

  const branch = node.branches[branchIndex];
  if (!branch) return model;

  const withoutBranch = deleteBranch(model, index, branchIndex);
  // deleteBranch may have collapsed the group into a stage; either way the position it occupied is
  // still `index`, so the unnested branch goes straight after it.
  const nodes = [...withoutBranch.nodes];
  nodes.splice(index + 1, 0, { kind: "stage", stage: branch });
  return { ...withoutBranch, nodes };
}

/**
 * Appends a neighbouring sequential stage to a group as a branch.
 *
 * Only an immediate neighbour, for the same reason grouping requires adjacency: pulling in a distant
 * stage would move everything between it and the group.
 */
export function moveIntoGroup(model: PipelineModel, stageIndex: number, groupIndex: number): PipelineModel {
  if (Math.abs(stageIndex - groupIndex) !== 1) return model;
  const stage = model.nodes[stageIndex];
  const target = model.nodes[groupIndex];
  if (stage?.kind !== "stage" || target?.kind !== "parallel") return model;

  const nodes = model.nodes
    .map((node, i) =>
      i === groupIndex ? { ...target, branches: [...target.branches, stage.stage] } : node)
    .filter((_, i) => i !== stageIndex);
  return { ...model, nodes };
}

/** Branch names used more than once in a group. Jenkins keys branches by name, so these are ambiguous. */
export function duplicateBranchNames(branches: PipelineStage[]): string[] {
  const seen = new Map<string, number>();
  for (const branch of branches) {
    const key = branch.name.trim().toLowerCase();
    if (key) seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  return [...seen.entries()].filter(([, n]) => n > 1).map(([name]) => name);
}

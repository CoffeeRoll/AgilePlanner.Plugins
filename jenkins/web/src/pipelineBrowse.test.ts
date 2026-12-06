import { describe, expect, it } from "vitest";
import type { PipelineDto } from "./pipelineTypes";
import { defaultDescending, filterSortPipelines, isLinked, shownView, type PipelineBrowseOptions } from "./pipelineBrowse";

function pipeline(p: Partial<PipelineDto> & { id: number; number: number }): PipelineDto {
  return {
    projectId: 1,
    refCode: `PL-${p.number}`,
    name: "",
    definition: "",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    createdByName: "x",
    lastRunStatus: null,
    lastRunUrl: null,
    lastRunSyncedAt: null,
    ...p,
  };
}

const opts = (o: Partial<PipelineBrowseOptions>): PipelineBrowseOptions => ({
  search: "",
  lastRun: "all",
  sort: "updated",
  descending: true,
  ...o,
});

const ids = (ps: PipelineDto[]) => ps.map((p) => p.id);
// Stage count keyed off id for deterministic tests.
const stagesOf = (p: PipelineDto) => ({ 1: 4, 2: 6, 3: 2 })[p.id] ?? 0;

describe("filterSortPipelines", () => {
  const a = pipeline({ id: 1, number: 3, name: "Build & deploy", lastRunStatus: "success", lastRunUrl: "http://ci/3", lastRunSyncedAt: "2026-08-02T00:00:00Z", updatedAt: "2026-08-03T00:00:00Z" });
  const b = pipeline({ id: 2, number: 7, name: "Nightly e2e", lastRunStatus: "failed", lastRunUrl: "http://ci/7", lastRunSyncedAt: "2026-08-04T00:00:00Z", updatedAt: "2026-08-04T00:00:00Z" });
  const c = pipeline({ id: 3, number: 9, name: "Lint", lastRunStatus: null, lastRunUrl: null, updatedAt: "2026-07-28T00:00:00Z" });
  const all = [a, b, c];

  it("searches ref and name", () => {
    expect(ids(filterSortPipelines(all, opts({ search: "deploy" }), stagesOf))).toEqual([1]);
    expect(ids(filterSortPipelines(all, opts({ search: "PL-9" }), stagesOf))).toEqual([3]);
  });

  it("filters by last CI-run outcome", () => {
    expect(ids(filterSortPipelines(all, opts({ lastRun: "passing" }), stagesOf))).toEqual([1]);
    expect(ids(filterSortPipelines(all, opts({ lastRun: "failing" }), stagesOf))).toEqual([2]);
    expect(ids(filterSortPipelines(all, opts({ lastRun: "unlinked" }), stagesOf))).toEqual([3]);
  });

  it("sorts by updated descending by default", () => {
    expect(ids(filterSortPipelines(all, opts({}), stagesOf))).toEqual([2, 1, 3]);
  });

  it("sorts by stages and flips with the descending flag", () => {
    expect(ids(filterSortPipelines(all, opts({ sort: "stages", descending: false }), stagesOf))).toEqual([3, 1, 2]);
    expect(ids(filterSortPipelines(all, opts({ sort: "stages", descending: true }), stagesOf))).toEqual([2, 1, 3]);
  });

  it("sorts by name ascending", () => {
    expect(ids(filterSortPipelines(all, opts({ sort: "name", descending: false }), stagesOf))).toEqual([1, 3, 2]);
  });
});

describe("isLinked / defaultDescending", () => {
  it("is linked when a CI status or url is present", () => {
    expect(isLinked(pipeline({ id: 1, number: 1, lastRunStatus: "success" }))).toBe(true);
    expect(isLinked(pipeline({ id: 2, number: 2, lastRunUrl: "http://ci/2" }))).toBe(true);
    expect(isLinked(pipeline({ id: 3, number: 3 }))).toBe(false);
  });

  it("defaults name ascending, everything else descending", () => {
    expect(defaultDescending("name")).toBe(false);
    expect(defaultDescending("ref")).toBe(true);
    expect(defaultDescending("stages")).toBe(true);
    expect(defaultDescending("updated")).toBe(true);
  });
});

describe("shownView", () => {
  it("shows the view chosen on a wider screen", () => {
    expect(shownView(false, "table")).toBe("table");
    expect(shownView(false, "cards")).toBe("cards");
  });

  it("shows the cards on a phone, even where the table was chosen", () => {
    expect(shownView(true, "table")).toBe("cards");
    expect(shownView(true, "cards")).toBe("cards");
  });
});

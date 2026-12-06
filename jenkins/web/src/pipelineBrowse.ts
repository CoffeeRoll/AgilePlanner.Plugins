import type { PipelineDto } from "./pipelineTypes";
import {
  isCiBuilding,
  isCiFail,
  isCiPass,
} from "@agileplanner/plugin-sdk";

export type LastRunFilter = "all" | "passing" | "failing" | "building" | "unlinked";
export type PipelineSortKey = "ref" | "name" | "stages" | "lastrun" | "updated";

/** A pipeline is "linked" once it references a CI job (so it has a status/url to run and open). */
export const isLinked = (p: PipelineDto) => p.lastRunStatus != null || p.lastRunUrl != null;

/** Text columns default to ascending; numeric/date columns to descending. */
export const defaultDescending = (key: PipelineSortKey) => key !== "name";

export type PipelineView = "cards" | "table";

/**
 * The view the list shows: the one chosen, except on a phone, which shows the cards whatever was
 * chosen and leaves the choice stored for a wider screen (core's FrontendPlugins.md, Phones).
 */
export const shownView = (isPhone: boolean, chosen: PipelineView): PipelineView => (isPhone ? "cards" : chosen);

export interface PipelineBrowseOptions {
  search: string;
  lastRun: LastRunFilter;
  sort: PipelineSortKey;
  descending: boolean;
}

/** The browse list's filter + sort, extracted pure for testing. `stagesOf` supplies each
 * pipeline's stage count (parsing the Jenkinsfile is done once by the caller). */
export function filterSortPipelines(
  pipelines: PipelineDto[],
  o: PipelineBrowseOptions,
  stagesOf: (p: PipelineDto) => number,
): PipelineDto[] {
  const q = o.search.trim().toLowerCase();
  const asc = (a: PipelineDto, b: PipelineDto): number => {
    switch (o.sort) {
      case "ref":
        return a.number - b.number;
      case "name":
        return a.name.localeCompare(b.name);
      case "stages":
        return stagesOf(a) - stagesOf(b);
      case "lastrun":
        return (a.lastRunSyncedAt ? Date.parse(a.lastRunSyncedAt) : 0) - (b.lastRunSyncedAt ? Date.parse(b.lastRunSyncedAt) : 0);
      default:
        return Date.parse(a.updatedAt) - Date.parse(b.updatedAt);
    }
  };
  const dir = o.descending ? -1 : 1;
  return pipelines
    .filter((p) => {
      if (q && !`${p.refCode} ${p.name}`.toLowerCase().includes(q)) return false;
      if (o.lastRun === "passing" && !isCiPass(p.lastRunStatus)) return false;
      if (o.lastRun === "failing" && !isCiFail(p.lastRunStatus)) return false;
      if (o.lastRun === "building" && !isCiBuilding(p.lastRunStatus)) return false;
      if (o.lastRun === "unlinked" && isLinked(p)) return false;
      return true;
    })
    .sort((a, b) => dir * (asc(a, b) || a.number - b.number));
}

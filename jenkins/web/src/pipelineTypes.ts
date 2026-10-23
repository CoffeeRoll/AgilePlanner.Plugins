/**
 * The pipeline and stage-template shapes.
 *
 * These lived in core's `types.ts` and were re-exported through the plugin SDK, which meant the
 * app's own contract knew what a pipeline was for the benefit of exactly one plugin. Nothing in
 * core ever read them (Specs/CodeQualityReview.md B2), so they moved here, where the endpoints
 * that produce them already live.
 *
 * They mirror the DTOs this plugin's controllers return. Keeping them beside the endpoints that
 * fetch them is the point: a change to the wire format is now a change in one project.
 */

import type { MessageDto } from "@agileplanner/plugin-sdk";

/** A CI/CD pipeline definition (Jenkinsfile), linked via the reference graph to the Jenkins
 * job that runs it and the repo/work it builds. */
export interface PipelineDto {
  id: number;
  projectId: number;
  number: number;
  /** Display ref, e.g. "PL-3". */
  refCode: string;
  name: string;
  definition: string;
  createdAt: string;
  updatedAt: string;
  createdByName: string;
  // Linked-CI summary (enriched on list responses; from the linked "job" reference, since
  // pipelines run externally). Null when no CI job is linked.
  /** The linked CI job's last status ("success" | "failure" | "building" | ...). */
  lastRunStatus?: string | null;
  /** The linked CI job's browser URL, for "Open in CI". */
  lastRunUrl?: string | null;
  /** When that CI status was last synced from the provider. */
  lastRunSyncedAt?: string | null;
}

export interface CreatePipelineDto {
  projectId: number;
  name: string;
  definition?: string | null;
}

export interface UpdatePipelineDto {
  name: string;
  definition: string;
}

/** Outcome of triggering a pipeline's linked CI job. */
export interface PipelineRunResultDto {
  started: boolean;
  /** What the run reported, in English. */
  message?: string | null;
  /** The same with its code, for the reader's language. */
  messageCoded?: MessageDto | null;
  url?: string | null;
}

/** A reusable pipeline stage from the project's stage library. */
export interface StageTemplateDto {
  id: number;
  projectId: number;
  number: number;
  /** Display ref, e.g. "ST-2" - also the link marker used in Jenkinsfiles. */
  refCode: string;
  name: string;
  /** Steps as JSON ([{"type":"sh","text":"..."}, ...]). */
  stepsJson: string;
  /** How many pipelines reference this stage (its "// shared: ST-n" marker). Enriched on list
   * responses. Informational - a stage link is a copy-with-back-link, not a hard dependency. */
  usedByPipelineCount: number;
  createdAt: string;
  updatedAt: string;
  createdByName: string;
}

export interface CreateStageTemplateDto {
  projectId: number;
  name: string;
  stepsJson: string;
}

export interface UpdateStageTemplateDto {
  name: string;
  stepsJson: string;
}

import { api } from "@agileplanner/plugin-sdk";
import type { MessageDto } from "@agileplanner/plugin-sdk";
import type { CreatePipelineDto, CreateStageTemplateDto, PipelineDto, PipelineRunResultDto, StageTemplateDto, UpdatePipelineDto, UpdateStageTemplateDto } from "./pipelineTypes";

/**
 * The Jenkins plugin's own API surface, injected into the host's RTK Query slice.
 *
 * These lived in core's `store/api.ts` until phase 2 of Specs/FrontendPlugins.md. Nothing about
 * the requests changed; what changed is who owns them. `injectEndpoints` adds them to the one
 * slice the app already has, so the cache, the base query and the auth header stay shared - a
 * plugin with its own `createApi` would have its own cache and its own idea of who is signed in.
 *
 * The cache vocabulary is this plugin's too. RTK Query requires a tag to exist on the base slice
 * before an injected endpoint may use it, and listing "Pipelines" and "StageTemplates" in core's
 * `tagTypes` would be core carrying one plugin's nouns so that plugin could invalidate its own
 * caches. `enhanceEndpoints({ addTagTypes })` pushes into the live slice's tag list, so the
 * registration happens here (Specs/CodeQualityReview.md B2).
 */

/** One stage of a run, as the pipeline page renders it. */
export interface PipelineRunStage {
  id: string;
  name: string;
  status: RunStatus;
  durationMs: number;
  hasLog: boolean;
}

/** Our vocabulary, not Jenkins'. Mapped server-side so the UI never sees a CI server's names. */
export type RunStatus =
  | "Pending" | "Running" | "Succeeded" | "Failed"
  | "Unstable" | "Aborted" | "Skipped" | "AwaitingInput" | "Unknown";

export interface PipelineRun {
  number: number;
  status: RunStatus;
  startedAt?: string | null;
  durationMs: number;
  /** Still changing, so keep polling. Derived server-side. */
  isLive: boolean;
  url?: string | null;
  stages: PipelineRunStage[];
}

/**
 * Runs, or the reason there are none. The three "no data" cases are values rather than errors
 * because the pipeline page must render when CI is down (Specs/PipelineEditor.md).
 */
export interface PipelineRuns {
  runs: PipelineRun[];
  /** No CI job linked at all - normal, and different from CI being broken. */
  notLinked?: boolean;
  /** Linked, but could not be read. Names what failed. */
  unavailable?: string | null;
  /** The same with its code, for the reader's language. */
  unavailableCoded?: MessageDto | null;
  /** Jenkins answered but has no Workflow API, so only build-level status exists. */
  stageDetailUnavailable?: boolean;
}

// Registered before injecting: an endpoint may not reference a tag the slice has not been told
// about. Mutates the shared slice, which is the point - there is one cache, and it is the host's.
const jenkinsApi = api
  .enhanceEndpoints({ addTagTypes: ["Pipelines", "StageTemplates"] })
  .injectEndpoints({
  endpoints: (build) => ({
    // ---- Runs (read-only; see Specs/PipelineEditor.md "Live run visibility") ----
    getPipelineRuns: build.query<PipelineRuns, number>({
      query: (pipelineId) => `pipelines/${pipelineId}/runs`,
      // Tagged so that triggering a run refetches this immediately. Without it, pressing Run on
      // the pipelines page changed nothing here: the run view had stopped polling when the
      // PREVIOUS run finished, and nothing told it a new build existed - so the page sat on a
      // stale run until somebody pressed Refresh.
      //
      // "Pipelines" rather than a tag of its own because a plugin cannot yet add to the base
      // slice's tagTypes (open question 3 in Specs/FrontendPlugins.md, noted above). The cost is
      // that editing a definition also refetches runs, which is cheap and arguably right - the
      // graph's skeleton is parsed from that definition.
      providesTags: ["Pipelines"],
    }),
    getPipelineRun: build.query<PipelineRuns, { pipelineId: number; number: number }>({
      query: ({ pipelineId, number }) => `pipelines/${pipelineId}/runs/${number}`,
    }),
    getPipelineStageLog: build.query<
      { text: string; unavailable?: string | null; unavailableCoded?: MessageDto | null },
      { pipelineId: number; number: number; stageId: string }
    >({
      query: ({ pipelineId, number, stageId }) =>
        `pipelines/${pipelineId}/runs/${number}/stages/${stageId}/log`,
    }),
    // ---- Pipelines ----
    // Whether Jenkins reports builds back, so the pages may poll it less while the project's
    // live stream is open.
    getBuildNotices: build.query<{ enabled: boolean }, void>({
      query: () => `pipelines/build-notices`,
    }),
    getPipelines: build.query<PipelineDto[], number>({
      query: (projectId) => `pipelines?projectId=${projectId}`,
      providesTags: ["Pipelines"],
    }),
    createPipeline: build.mutation<PipelineDto, CreatePipelineDto>({
      query: (body) => ({ url: "pipelines", method: "POST", body }),
      invalidatesTags: ["Pipelines"],
    }),
    updatePipeline: build.mutation<PipelineDto, { id: number; body: UpdatePipelineDto }>({
      query: ({ id, body }) => ({ url: `pipelines/${id}`, method: "PUT", body }),
      // Pipeline refs cache their title in the graph, so refresh those rows too.
      invalidatesTags: ["Pipelines", "Resources"],
    }),
    deletePipeline: build.mutation<void, number>({
      query: (id) => ({ url: `pipelines/${id}`, method: "DELETE" }),
      invalidatesTags: ["Pipelines", "Resources"],
    }),
    // Triggers the pipeline's linked CI job (e.g. its Jenkins job reference).
    runPipeline: build.mutation<PipelineRunResultDto, number>({
      query: (id) => ({ url: `pipelines/${id}/run`, method: "POST" }),
      // A run provisions the pipeline's own job, records its url, and attaches it as a
      // reference - so the browse row (status, "Open in CI") and its references both change.
      invalidatesTags: ["Resources", "Pipelines"],
    }),

    // ---- Stage library: reusable stages shared across a project's pipelines ----
    getStageTemplates: build.query<StageTemplateDto[], number>({
      query: (projectId) => `stagetemplates?projectId=${projectId}`,
      providesTags: ["StageTemplates"],
    }),
    createStageTemplate: build.mutation<StageTemplateDto, CreateStageTemplateDto>({
      query: (body) => ({ url: "stagetemplates", method: "POST", body }),
      invalidatesTags: ["StageTemplates"],
    }),
    updateStageTemplate: build.mutation<StageTemplateDto, { id: number; body: UpdateStageTemplateDto }>({
      query: ({ id, body }) => ({ url: `stagetemplates/${id}`, method: "PUT", body }),
      invalidatesTags: ["StageTemplates"],
    }),
    deleteStageTemplate: build.mutation<void, number>({
      query: (id) => ({ url: `stagetemplates/${id}`, method: "DELETE" }),
      invalidatesTags: ["StageTemplates"],
    }),
  }),
});

export const {
  useCreatePipelineMutation,
  useCreateStageTemplateMutation,
  useDeletePipelineMutation,
  useDeleteStageTemplateMutation,
  useGetBuildNoticesQuery,
  useGetPipelineRunQuery,
  useGetPipelineRunsQuery,
  useGetPipelineStageLogQuery,
  useGetPipelinesQuery,
  useGetStageTemplatesQuery,
  useRunPipelineMutation,
  useUpdatePipelineMutation,
  useUpdateStageTemplateMutation,
} = jenkinsApi;

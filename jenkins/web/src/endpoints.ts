import { api } from "@agileplanner/plugin-sdk";
import type {
  CreatePipelineDto,
  CreateStageTemplateDto,
  PipelineDto,
  PipelineRunResultDto,
  StageTemplateDto,
  UpdatePipelineDto,
  UpdateStageTemplateDto,
} from "@agileplanner/plugin-sdk";

/**
 * The Jenkins plugin's own API surface, injected into the host's RTK Query slice.
 *
 * These lived in core's `store/api.ts` until phase 2 of Specs/FrontendPlugins.md. Nothing about
 * the requests changed; what changed is who owns them. `injectEndpoints` adds them to the one
 * slice the app already has, so the cache, the base query and the auth header stay shared — a
 * plugin with its own `createApi` would have its own cache and its own idea of who is signed in.
 *
 * One coupling worth naming: the tags below ("Pipelines", "StageTemplates") are still declared
 * in core's `tagTypes`, because RTK Query requires a tag to exist on the base slice before an
 * injected endpoint may use it. So a plugin can own its endpoints but not yet its cache
 * vocabulary. That is open question 3 in Specs/FrontendPlugins.md, and it is the thing to solve
 * before a plugin from outside this repo can invalidate its own caches.
 */
const jenkinsApi = api.injectEndpoints({
  endpoints: (build) => ({
    // ---- Pipelines ----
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
      // reference — so the browse row (status, "Open in CI") and its references both change.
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
  useGetPipelinesQuery,
  useGetStageTemplatesQuery,
  useRunPipelineMutation,
  useUpdatePipelineMutation,
  useUpdateStageTemplateMutation,
} = jenkinsApi;

import { api } from "@agileplanner/plugin-sdk";
import type { CreatedBranchDto, RepositoryDto } from "@agileplanner/plugin-sdk";

/**
 * Source-control endpoints, owned by the Gitea plugin and injected into the host's slice.
 * See the note in the Jenkins plugin's endpoints.ts for why injection rather than a slice of
 * its own, and for the one coupling that remains (tag types).
 *
 * These are provider-agnostic paths - `repos` fans out across whatever repository providers
 * are configured - but Gitea is the only one, and the branch-creation UI is this plugin's.
 * If a second source-control plugin ever appears, this is the first thing to reconsider:
 * two plugins injecting the same endpoint name would collide.
 */
const giteaApi = api.injectEndpoints({
  endpoints: (build) => ({
    getRepos: build.query<RepositoryDto[], number>({
      query: (projectId) => `repos?projectId=${projectId}`,
    }),
    getRepoBranches: build.query<string[], { projectId: number; provider: string; repo: string }>({
      query: ({ projectId, provider, repo }) =>
        `repos/branches?projectId=${projectId}&provider=${encodeURIComponent(provider)}&repo=${encodeURIComponent(repo)}`,
    }),
    createBranch: build.mutation<
      CreatedBranchDto,
      { projectId: number; provider: string; repository: string; name: string; fromBranch: string; cardRef?: string }
    >({
      query: (body) => ({ url: "repos/branches", method: "POST", body }),
      // The new branch is attached to the card (by its "AGP-42" ref) as a reference.
      invalidatesTags: ["Resources"],
    }),
  }),
});

export const { useCreateBranchMutation, useGetRepoBranchesQuery, useGetReposQuery } = giteaApi;

import { api } from "@agileplanner/plugin-sdk";
import type { WikiPageLinkDto } from "@agileplanner/plugin-sdk";

/**
 * Wiki.js endpoints, owned by this plugin and injected into the host's slice. See the note in
 * the Jenkins plugin's endpoints.ts for why injection rather than a slice of its own.
 */
const wikijsApi = api.injectEndpoints({
  endpoints: (build) => ({
    /** Creates (or updates) the wiki page backing a requirement and links it as a reference. */
    publishRequirementWiki: build.mutation<
      WikiPageLinkDto,
      { projectId: number; requirementRef: string; projectKey: string; title: string; markdown: string }
    >({
      query: (body) => ({ url: `wikijs/requirement-page`, method: "POST", body }),
      invalidatesTags: ["Resources"],
    }),
  }),
});

export const { usePublishRequirementWikiMutation } = wikijsApi;

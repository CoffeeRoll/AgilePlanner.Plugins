import { api } from "@agileplanner/plugin-sdk";
import type { PokerSessionDto, PokerSessionSummaryDto } from "./pokerTypes";

/**
 * Planning-poker endpoints, owned by this plugin and injected into the host's slice. See the
 * note in the Jenkins plugin's endpoints.ts for why injection rather than a slice of its own.
 *
 * Poker is the feature plugin rather than an integration - no external service, just a slice
 * of product that a project can switch off - so this is the closest thing here to what a
 * third-party plugin will look like: its own pages, its own routes, its own endpoints.
 */
// This plugin's own cache tag, registered on the host's slice rather than declared in core's
// tagTypes (Specs/CodeQualityReview.md B2).
const pokerApi = api
  .enhanceEndpoints({ addTagTypes: ["Poker"] })
  .injectEndpoints({
  endpoints: (build) => ({
    getPokerSessions: build.query<PokerSessionSummaryDto[], number>({
      query: (projectId) => `poker/sessions?projectId=${projectId}`,
      providesTags: ["Poker"],
    }),
    getPokerSession: build.query<PokerSessionDto, number>({
      query: (id) => `poker/sessions/${id}`,
      providesTags: ["Poker"],
    }),
    createPokerSession: build.mutation<PokerSessionDto, { projectId: number }>({
      query: (body) => ({ url: "poker/sessions", method: "POST", body }),
      invalidatesTags: ["Poker"],
    }),
    selectPokerCard: build.mutation<void, { sessionId: number; cardId: number }>({
      query: ({ sessionId, cardId }) => ({ url: `poker/sessions/${sessionId}/card`, method: "PUT", body: { cardId } }),
      invalidatesTags: ["Poker"],
    }),
    castPokerVote: build.mutation<void, { sessionId: number; value: string }>({
      query: ({ sessionId, value }) => ({ url: `poker/sessions/${sessionId}/vote`, method: "PUT", body: { value } }),
      invalidatesTags: ["Poker"],
    }),
    revealPokerVotes: build.mutation<void, number>({
      query: (sessionId) => ({ url: `poker/sessions/${sessionId}/reveal`, method: "POST" }),
      invalidatesTags: ["Poker"],
    }),
    clearPokerVotes: build.mutation<void, number>({
      query: (sessionId) => ({ url: `poker/sessions/${sessionId}/clear`, method: "POST" }),
      invalidatesTags: ["Poker"],
    }),
    applyPokerPoints: build.mutation<void, { sessionId: number; points: number }>({
      query: ({ sessionId, points }) => ({ url: `poker/sessions/${sessionId}/apply`, method: "POST", body: { points } }),
      // The task's story points change, so refresh card views too.
      invalidatesTags: ["Poker", "Cards"],
    }),
    endPokerSession: build.mutation<void, number>({
      query: (sessionId) => ({ url: `poker/sessions/${sessionId}`, method: "DELETE" }),
      invalidatesTags: ["Poker"],
    }),
  }),
});

export const {
  useApplyPokerPointsMutation,
  useCastPokerVoteMutation,
  useClearPokerVotesMutation,
  useCreatePokerSessionMutation,
  useEndPokerSessionMutation,
  useGetPokerSessionQuery,
  useGetPokerSessionsQuery,
  useRevealPokerVotesMutation,
  useSelectPokerCardMutation,
} = pokerApi;

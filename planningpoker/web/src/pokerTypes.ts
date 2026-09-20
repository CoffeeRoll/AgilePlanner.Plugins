/**
 * The planning poker session shapes.
 *
 * These lived in core's `types.ts` and reached this plugin through the SDK's bulk type re-export,
 * which meant the application's own contract carried a plugin's vocabulary for no core reader
 * (Specs/CodeQualityReview.md B2). They moved here, beside the endpoints that fetch them.
 */

// CardDto stays core's: a card is the application's concept, and this plugin estimates one.
import type { CardDto } from "@agileplanner/plugin-sdk";

export interface PokerVoterDto {
  userId: string;
  displayName: string;
  profileImageUrl?: string | null;
  /** Null while hidden; "0".."21", "coffee", or "?" once revealed / for your own vote. */
  value?: string | null;
}

/** A room in the project's poker lobby (one per user per project). */
export interface PokerSessionSummaryDto {
  id: number;
  projectId: number;
  facilitatorName: string;
  createdAt: string;
  currentCardRef?: string | null;
  currentCardTitle?: string | null;
  voterCount: number;
}

export interface PokerSessionDto {
  id: number;
  projectId: number;
  facilitatorUserId: string;
  facilitatorName: string;
  createdAt: string;
  revealed: boolean;
  /** Whether the caller initiated the session (steering rights). */
  isFacilitator: boolean;
  /** The caller's own vote in the current round. */
  myVote?: string | null;
  /** The task being pointed - full details for every participant. */
  currentCard?: CardDto | null;
  votes: PokerVoterDto[];
}

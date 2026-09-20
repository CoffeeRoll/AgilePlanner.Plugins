using AgilePlanner.Dtos.Planner;
using System;
using System.Collections.Generic;

namespace AgilePlanner.Plugins.PlanningPoker
{
    /// <summary>
    /// A room in the project's poker lobby.
    /// </summary>
    public class PokerSessionSummaryDto
    {
        public long Id { get; set; }
        public long ProjectId { get; set; }
        public string FacilitatorName { get; set; } = string.Empty;
        public DateTime CreatedAt { get; set; }
        public string? CurrentCardRef { get; set; }
        public string? CurrentCardTitle { get; set; }
        public int VoterCount { get; set; }
    }

    /// <summary>
    /// Full room state for participants, personalized to the viewer (IsFacilitator,
    /// MyVote, and vote masking).
    /// </summary>
    public class PokerSessionDto
    {
        public long Id { get; set; }
        public long ProjectId { get; set; }
        public Guid FacilitatorUserId { get; set; }
        public string FacilitatorName { get; set; } = string.Empty;
        public DateTime CreatedAt { get; set; }
        public bool Revealed { get; set; }

        /// <summary>
        /// Whether the CALLER is the facilitator (steering rights).
        /// </summary>
        public bool IsFacilitator { get; set; }

        /// <summary>
        /// The caller's own vote in the current round, if any.
        /// </summary>
        public string? MyVote { get; set; }

        /// <summary>
        /// The task being pointed - full details so every participant sees what
        /// they're estimating. Read through the SDK's work-item seam; null when nothing is
        /// selected (or the card has since been deleted).
        /// </summary>
        public CardDto? CurrentCard { get; set; }

        public List<PokerVoterDto> Votes { get; set; } = new();
    }

    public class PokerVoterDto
    {
        public Guid UserId { get; set; }
        public string DisplayName { get; set; } = string.Empty;
        public string? ProfileImageUrl { get; set; }

        /// <summary>
        /// Null while hidden (only revealed votes and your own carry a value).
        /// "0".."21", "coffee", or "?".
        /// </summary>
        public string? Value { get; set; }
    }

    public class CreatePokerSessionDto
    {
        public long ProjectId { get; set; }
    }

    public class SelectPokerCardDto
    {
        public long CardId { get; set; }
    }

    public class CastPokerVoteDto
    {
        /// <summary>
        /// "0".."21" (Fibonacci), "coffee" (needs more discussion), or "?"
        /// (not enough information).
        /// </summary>
        public required string Value { get; set; }
    }

    public class ApplyPokerPointsDto
    {
        public int Points { get; set; }
    }
}

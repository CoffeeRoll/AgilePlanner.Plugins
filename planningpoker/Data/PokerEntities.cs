using System;

namespace AgilePlanner.Plugins.PlanningPoker.Data;

/// <summary>
/// Plugin-local copy of the host's audit columns, so this plugin's tables match the shape of the
/// core <c>public."PokerSessions"</c> table exactly - which is what lets the cutover "adopt"
/// migration move it into the plugin's schema unchanged.
/// </summary>
public abstract class AuditableEntity
{
    public long Id { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
    public long CreatedByUserId { get; set; }
    public string CreatedByName { get; set; } = null!;
    public bool IsDeleted { get; set; }
}

/// <summary>
/// A planning-poker room. Each project member gets at most one room (keyed by facilitator),
/// created on demand; others join it and vote on the task the facilitator selects. Only the
/// facilitator may pick the task, reveal the votes, and apply points. Ending a room hard-
/// deletes it and its votes, so there is no closed/ended state to track.
/// </summary>
/// <remarks>
/// <see cref="ProjectId"/>, <see cref="CurrentCardId"/> and
/// <see cref="FacilitatorUserId"/> are <b>soft references</b> (bare ids, no navigations and no
/// cross-schema FKs): the plugin's schema stays independent of core's. Rooms are ephemeral, so a
/// row left pointing at a deleted card or project is harmless - reads resolve it through
/// <c>IPluginData</c> (<c>WorkItems.GetAsync</c>), which returns null once the card is gone, so
/// the room simply shows no task. Note that is the MISSING case only: an item in a project the
/// acting user may not read throws instead, which a room should not be swallowing.
/// </remarks>
public class PokerSession : AuditableEntity
{
    public long ProjectId { get; set; }

    /// <summary>
    /// The initiator; the only user allowed to steer the room. Unique per project
    /// (one room per user), so the "create room" action is idempotent.
    /// </summary>
    public Guid FacilitatorUserId { get; set; }

    /// <summary>
    /// The task currently being pointed (null until the facilitator picks one).
    /// </summary>
    public long? CurrentCardId { get; set; }

    /// <summary>
    /// Whether the current round's votes are face-up.
    /// </summary>
    public bool Revealed { get; set; }
}

/// <summary>
/// A participant's estimate in a poker session's current round. One vote per user
/// per session; values are hidden from other members until the facilitator reveals. Values
/// are strings so the non-numeric cards fit the same slot: "0".."21", "coffee" (needs more
/// discussion), "?" (not enough information).
/// </summary>
public class PokerVote
{
    public long Id { get; set; }
    public long PokerSessionId { get; set; }
    public PokerSession PokerSession { get; set; } = default!;
    public Guid UserId { get; set; }
    public string Value { get; set; } = string.Empty;
    public DateTime UpdatedAt { get; set; }
}

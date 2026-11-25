using AgilePlanner.Dtos.Planner;
using AgilePlanner.Plugins.PlanningPoker.Data;
using AgilePlanner.PluginSdk;
using Microsoft.Extensions.Logging;
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Security.Claims;
using System.Threading;
using System.Threading.Tasks;

namespace AgilePlanner.Plugins.PlanningPoker;

public interface IPlanningPokerService
{
    Task<long?> GetProjectIdAsync(long sessionId);
    Task<Guid?> GetFacilitatorAsync(long sessionId);
    Task<IReadOnlyList<PokerSessionSummaryDto>> GetOpenSessionsAsync(long projectId, ClaimsPrincipal user, CancellationToken ct);
    Task<PokerSessionDto> CreateAsync(long projectId, Guid facilitatorId, string facilitatorName, ClaimsPrincipal user, CancellationToken ct);
    Task<PokerSessionDto?> GetSessionAsync(long sessionId, Guid? viewerId, ClaimsPrincipal user, CancellationToken ct);
    Task<bool> SelectCardAsync(long sessionId, long cardId, ClaimsPrincipal user, CancellationToken ct);
    Task<bool> CastAsync(long sessionId, Guid userId, string value);
    Task<bool> RevealAsync(long sessionId);
    Task<bool> ClearAsync(long sessionId);
    Task<bool> ApplyPointsAsync(long sessionId, int points, ClaimsPrincipal user, CancellationToken ct);
    Task<bool> EndAsync(long sessionId);
}

/// <summary>
/// Planning-poker rooms: a member starts a session (one per user per project - creating again
/// rejoins the same room), others join it, and everyone votes with hidden values on the task
/// the FACILITATOR selects. Only the facilitator reveals, applies points, and ends the room;
/// ending hard-deletes it and its votes. The deck is Fibonacci 0-21 plus "coffee" (needs more
/// discussion) and "?" (not enough information) - non-numeric votes are excluded from the
/// suggested average.
/// </summary>
/// <remarks>
/// Owned entirely by this plugin. Its touch-points on core data go through
/// <see cref="IPluginData{TPlugin}"/> as the ACTING USER, so nothing poker does can exceed what the
/// person clicking could have done in the UI - plus <see cref="IUserDirectory"/> for names and
/// avatars on votes. Every method that reaches core data therefore takes the caller's principal:
/// there is no ambient user, because an implicit one is how permission checks get skipped.
/// </remarks>
public class PlanningPokerService(
    IPokerSessionRepository _sessions,
    IPokerVoteRepository _votes,
    IPluginData<PlanningPokerPlugin> _data,
    IUserDirectory _users,
    ILiveNotices<PlanningPokerPlugin> _notices,
    ILogger<PlanningPokerService> _logger) : IPlanningPokerService
{
    /// <summary>
    /// The topic of every notice this plugin sends: a room changed. Its id names the room. The
    /// lobby hears all of them, since its list shows each room's task and voter count.
    /// </summary>
    public const string SessionTopic = "session";

    /// <summary>
    /// The deck. Server-validated so garbage never lands in a round.
    /// </summary>
    private static readonly HashSet<string> AllowedValues =
        ["0", "1", "2", "3", "5", "8", "13", "21", "coffee", "?"];

    public async Task<long?> GetProjectIdAsync(long sessionId)
        => (await _sessions.GetByIdAsync(sessionId))?.ProjectId;

    public async Task<Guid?> GetFacilitatorAsync(long sessionId)
        => (await _sessions.GetByIdAsync(sessionId))?.FacilitatorUserId;

    public async Task<IReadOnlyList<PokerSessionSummaryDto>> GetOpenSessionsAsync(
        long projectId, ClaimsPrincipal user, CancellationToken ct)
    {
        var work = _data.AsUser(user).WorkItems;
        var summaries = new List<PokerSessionSummaryDto>();
        foreach (var session in await _sessions.GetByProjectAsync(projectId))
        {
            var card = await ReadSelectedCardAsync(work, session, ct);
            summaries.Add(new PokerSessionSummaryDto
            {
                Id = session.Id,
                ProjectId = session.ProjectId,
                FacilitatorName = session.CreatedByName,
                CreatedAt = session.CreatedAt,
                CurrentCardRef = card is null ? null : $"{card.ProjectKey}-{card.Number}",
                CurrentCardTitle = card?.Title,
                VoterCount = await _votes.CountForSessionAsync(session.Id),
            });
        }
        return summaries;
    }

    /// <summary>
    /// Creates the caller's room, or returns their existing one - one per user per
    /// project, so "create room" is idempotent.
    /// </summary>
    public async Task<PokerSessionDto> CreateAsync(
        long projectId, Guid facilitatorId, string facilitatorName, ClaimsPrincipal user, CancellationToken ct)
    {
        var existing = await _sessions.GetByProjectAndFacilitatorAsync(projectId, facilitatorId);
        if (existing is not null)
        {
            return (await GetSessionAsync(existing.Id, facilitatorId, user, ct))!;
        }

        var session = await _sessions.AddAsync(new PokerSession
        {
            ProjectId = projectId,
            FacilitatorUserId = facilitatorId,
            CreatedAt = DateTime.UtcNow,
            UpdatedAt = DateTime.UtcNow,
            CreatedByName = facilitatorName,
        });
        _logger.LogInformation("Poker room {SessionId} started in project {ProjectId} by {Facilitator}",
            session.Id, projectId, facilitatorName);
        Changed(session);
        return (await GetSessionAsync(session.Id, facilitatorId, user, ct))!;
    }

    /// <summary>
    /// Room state personalized to the viewer: their steering rights, their own vote,
    /// and everyone else's votes masked until revealed.
    /// </summary>
    public async Task<PokerSessionDto?> GetSessionAsync(
        long sessionId, Guid? viewerId, ClaimsPrincipal user, CancellationToken ct)
    {
        var session = await _sessions.GetByIdAsync(sessionId);
        if (session is null)
        {
            return null;
        }

        var votes = await _votes.GetForSessionAsync(sessionId);
        var dto = new PokerSessionDto
        {
            Id = session.Id,
            ProjectId = session.ProjectId,
            FacilitatorUserId = session.FacilitatorUserId,
            FacilitatorName = session.CreatedByName,
            CreatedAt = session.CreatedAt,
            Revealed = session.Revealed,
            IsFacilitator = viewerId == session.FacilitatorUserId,
            MyVote = votes.FirstOrDefault(v => v.UserId == viewerId)?.Value,
            CurrentCard = await ReadSelectedCardAsync(_data.AsUser(user).WorkItems, session, ct),
        };

        var users = await _users.GetAsync(votes.Select(v => v.UserId).Distinct().ToList(), ct);
        foreach (var vote in votes)
        {
            users.TryGetValue(vote.UserId, out var voter);
            dto.Votes.Add(new PokerVoterDto
            {
                UserId = vote.UserId,
                DisplayName = voter?.DisplayName ?? "Unknown",
                ProfileImageUrl = voter?.ProfileImageUrl,
                Value = session.Revealed || vote.UserId == viewerId ? vote.Value : null,
            });
        }
        return dto;
    }

    /// <summary>
    /// Facilitator picks the task: resets the round (votes cleared, face-down).
    /// </summary>
    /// <remarks>
    /// The card must live in the ROOM's project. The data API authorizes against the card's
    /// OWN project, which is a different question - without this check a facilitator could point a
    /// task from any other project they happen to belong to.
    /// </remarks>
    public async Task<bool> SelectCardAsync(long sessionId, long cardId, ClaimsPrincipal user, CancellationToken ct)
    {
        var session = await _sessions.GetByIdAsync(sessionId);
        if (session is null)
        {
            return false;
        }
        var card = await _data.AsUser(user).WorkItems.GetAsync(cardId, ct);
        if (card is null || card.ProjectId != session.ProjectId)
        {
            return false;
        }
        session.CurrentCardId = cardId;
        session.Revealed = false;
        await _votes.ClearForSessionAsync(sessionId);
        await _sessions.UpdateAsync(session);
        Changed(session);
        return true;
    }

    public async Task<bool> CastAsync(long sessionId, Guid userId, string value)
    {
        var session = await _sessions.GetByIdAsync(sessionId);
        if (session is null || session.CurrentCardId is null || !AllowedValues.Contains(value))
        {
            return false;
        }
        await _votes.UpsertAsync(sessionId, userId, value);
        Changed(session);
        return true;
    }

    public async Task<bool> RevealAsync(long sessionId)
    {
        var session = await _sessions.GetByIdAsync(sessionId);
        if (session is null)
        {
            return false;
        }
        session.Revealed = true;
        await _sessions.UpdateAsync(session);
        Changed(session);
        return true;
    }

    /// <summary>
    /// Clears the round for a re-vote on the same task.
    /// </summary>
    public async Task<bool> ClearAsync(long sessionId)
    {
        var session = await _sessions.GetByIdAsync(sessionId);
        if (session is null)
        {
            return false;
        }
        await _votes.ClearForSessionAsync(sessionId);
        session.Revealed = false;
        await _sessions.UpdateAsync(session);
        Changed(session);
        return true;
    }

    /// <summary>
    /// Writes the agreed points to the current task. An estimate-only update, so nothing
    /// else on the card is touched - and made as the facilitator, so it is refused if they could not
    /// have edited the card themselves.
    /// </summary>
    public async Task<bool> ApplyPointsAsync(long sessionId, int points, ClaimsPrincipal user, CancellationToken ct)
    {
        var session = await _sessions.GetByIdAsync(sessionId);
        if (session is null || session.CurrentCardId is not long cardId)
        {
            return false;
        }
        if (!await _data.AsUser(user).WorkItems.SetStoryPointsAsync(cardId, points, ct))
        {
            return false;
        }
        _logger.LogInformation("Poker room {SessionId} applied {Points} points to card {CardId}",
            sessionId, points, cardId);
        Changed(session);
        return true;
    }

    /// <summary>
    /// Ends the room: hard-deletes it and every vote, so nothing lingers in the DB.
    /// Idempotent - a second call finds nothing and reports not-found.
    /// </summary>
    public async Task<bool> EndAsync(long sessionId)
    {
        var session = await _sessions.GetByIdAsync(sessionId);
        if (session is null)
        {
            return false;
        }
        await _votes.ClearForSessionAsync(sessionId);
        await _sessions.DeleteAsync(session);
        _logger.LogInformation("Poker room {SessionId} ended and removed", sessionId);
        Changed(session);
        return true;
    }

    /// <summary>
    /// Tells the pages open on the room's project that it changed, so each participant's page and
    /// the lobby reload it. The reload goes through the session endpoint, which masks votes for
    /// each viewer, so the notice itself names only the room.
    /// </summary>
    private void Changed(PokerSession session) =>
        _notices.Changed(session.ProjectId, SessionTopic, session.Id.ToString(CultureInfo.InvariantCulture));

    /// <summary>
    /// The room's selected task, or null when there isn't one - or when the task has since moved out
    /// of this project. A room that outlives its task shows an empty task rather than failing to load.
    /// </summary>
    private static async Task<CardDto?> ReadSelectedCardAsync(
        IWorkItemData work, PokerSession session, CancellationToken ct)
    {
        if (session.CurrentCardId is not long cardId)
        {
            return null;
        }
        var card = await work.GetAsync(cardId, ct);
        return card?.ProjectId == session.ProjectId ? card : null;
    }
}

using AgilePlanner.Plugins.PlanningPoker.Data;
using AgilePlanner.PluginSdk;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using System.Threading;
using System.Threading.Tasks;

namespace AgilePlanner.Plugins.PlanningPoker.Controllers;

/// <summary>
/// Planning-poker rooms — served FROM the plugin assembly (discovered via MVC application parts)
/// at the same routes core used to own, so the frontend is unchanged. Any project editor can start
/// a session or vote in one; only the session's FACILITATOR (the initiator) can select the task,
/// reveal votes, apply points, and end the session. Reading a room needs project access only.
/// Endpoints answer 503 while the plugin's schema is still migrating (a brief startup window) or
/// permanently if its migration failed — the plugin disables itself, the host is unaffected.
/// </summary>
[ApiController]
[Authorize]
[Route("api/v1/poker/sessions")]
public class PlanningPokerController(
    IPlanningPokerService svc,
    IProjectAccess access,
    IPluginGate gate,
    PluginReadiness<PokerDbContext> readiness) : PluginControllerBase
{
    /// <summary>Non-null when the plugin's storage isn't ready; return it as-is.</summary>
    private IActionResult? Unready => readiness.Ready
        ? null
        : StatusCode(503, readiness.Error is null
            ? "Planning poker is still preparing its storage — try again in a moment."
            : $"Planning poker is unavailable (schema migration failed): {readiness.Error}");

    /// <summary>Whether the caller initiated the session (steering rights).</summary>
    private async Task<bool> IsFacilitator(long sessionId)
    {
        var facilitator = await svc.GetFacilitatorAsync(sessionId);
        var userId = await access.ResolveUserIdAsync(User);
        return facilitator is not null && userId is not null && facilitator == userId;
    }

    /// <summary>Read gate + this plugin's own per-project enable switch.</summary>
    private async Task<bool> CanUse(long projectId)
        => await access.CanAccessAsync(projectId, User) && gate.IsEnabledForProject(this, projectId);

    [HttpGet]
    public async Task<IActionResult> GetOpen([FromQuery] long projectId, CancellationToken ct)
    {
        if (Unready is { } unready)
        {
            return unready;
        }
        if (!await CanUse(projectId))
        {
            return Forbid();
        }
        return Ok(await svc.GetOpenSessionsAsync(projectId, User, ct));
    }

    [HttpPost]
    public async Task<IActionResult> Create(CreatePokerSessionDto dto, CancellationToken ct)
    {
        if (Unready is { } unready)
        {
            return unready;
        }
        if (!await access.CanEditAsync(dto.ProjectId, User) || !gate.IsEnabledForProject(this, dto.ProjectId))
        {
            return Forbid();
        }
        var userId = await access.ResolveUserIdAsync(User);
        if (userId is null)
        {
            return Forbid();
        }
        var created = await svc.CreateAsync(dto.ProjectId, userId.Value, CurrentUser, User, ct);
        return CreatedAtAction(nameof(Get), new { id = created.Id }, created);
    }

    [HttpGet("{id:long}")]
    public async Task<IActionResult> Get(long id, CancellationToken ct)
    {
        if (Unready is { } unready)
        {
            return unready;
        }
        var projectId = await svc.GetProjectIdAsync(id);
        if (projectId is null)
        {
            return NotFound();
        }
        if (!await CanUse(projectId.Value))
        {
            return Forbid();
        }
        var viewerId = await access.ResolveUserIdAsync(User);
        var session = await svc.GetSessionAsync(id, viewerId, User, ct);
        return session is null ? NotFound() : Ok(session);
    }

    /// <summary>Facilitator-only: pick the task to point (resets the round).</summary>
    [HttpPut("{id:long}/card")]
    public async Task<IActionResult> SelectCard(long id, SelectPokerCardDto dto, CancellationToken ct)
    {
        if (Unready is { } unready)
        {
            return unready;
        }
        if (!await IsFacilitator(id))
        {
            return Forbid();
        }
        var ok = await svc.SelectCardAsync(id, dto.CardId, User, ct);
        return ok ? NoContent() : BadRequest("The task must exist in this project and the session must be open.");
    }

    /// <summary>Any project editor in the room casts (or changes) their vote.</summary>
    [HttpPut("{id:long}/vote")]
    public async Task<IActionResult> Cast(long id, CastPokerVoteDto dto)
    {
        if (Unready is { } unready)
        {
            return unready;
        }
        var projectId = await svc.GetProjectIdAsync(id);
        if (projectId is null)
        {
            return NotFound();
        }
        if (!await access.CanEditAsync(projectId.Value, User) || !gate.IsEnabledForProject(this, projectId.Value))
        {
            return Forbid();
        }
        var userId = await access.ResolveUserIdAsync(User);
        if (userId is null)
        {
            return Forbid();
        }
        var ok = await svc.CastAsync(id, userId.Value, dto.Value);
        return ok ? NoContent() : BadRequest("Voting needs an open session with a selected task and a value from the deck.");
    }

    /// <summary>Facilitator-only: turn the votes face-up.</summary>
    [HttpPost("{id:long}/reveal")]
    public async Task<IActionResult> Reveal(long id)
    {
        if (Unready is { } unready)
        {
            return unready;
        }
        if (!await IsFacilitator(id))
        {
            return Forbid();
        }
        var ok = await svc.RevealAsync(id);
        return ok ? NoContent() : NotFound();
    }

    /// <summary>Facilitator-only: clear the round for a re-vote on the same task.</summary>
    [HttpPost("{id:long}/clear")]
    public async Task<IActionResult> Clear(long id)
    {
        if (Unready is { } unready)
        {
            return unready;
        }
        if (!await IsFacilitator(id))
        {
            return Forbid();
        }
        var ok = await svc.ClearAsync(id);
        return ok ? NoContent() : NotFound();
    }

    /// <summary>Facilitator-only: write the agreed points to the current task.</summary>
    [HttpPost("{id:long}/apply")]
    public async Task<IActionResult> Apply(long id, ApplyPokerPointsDto dto, CancellationToken ct)
    {
        if (Unready is { } unready)
        {
            return unready;
        }
        if (!await IsFacilitator(id))
        {
            return Forbid();
        }
        var ok = await svc.ApplyPointsAsync(id, dto.Points, User, ct);
        return ok ? NoContent() : BadRequest("The session must be open with a task selected.");
    }

    /// <summary>Ends the session. The facilitator may always end it; project admins may too
    /// (cleanup of rooms whose facilitator left).</summary>
    [HttpDelete("{id:long}")]
    public async Task<IActionResult> End(long id)
    {
        if (Unready is { } unready)
        {
            return unready;
        }
        var projectId = await svc.GetProjectIdAsync(id);
        if (projectId is null)
        {
            return NotFound();
        }
        if (!await IsFacilitator(id) && !await access.IsAdminAsync(projectId.Value, User))
        {
            return Forbid();
        }
        var ok = await svc.EndAsync(id);
        return ok ? NoContent() : NotFound();
    }
}

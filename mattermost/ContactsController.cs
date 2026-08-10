using AgilePlanner.PluginSdk;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;

namespace AgilePlanner.Plugins.Mattermost;

/// <summary>A project member's handle on the communication service, resolved live - never
/// persisted, so renames on the service show up on the next fetch. (Wire shape unchanged from
/// when core served this data.)</summary>
public sealed class MemberContactDto
{
    /// <summary>Provider key ("mattermost").</summary>
    public string Provider { get; set; } = string.Empty;

    /// <summary>Service display name for UI labels ("Mattermost").</summary>
    public string ProviderName { get; set; } = string.Empty;

    /// <summary>The member email the handle was matched by.</summary>
    public string Email { get; set; } = string.Empty;

    /// <summary>The member's current handle on the service.</summary>
    public string Handle { get; set; } = string.Empty;

    /// <summary>Deep link that opens a conversation with the member, when available.</summary>
    public string? Url { get; set; }
}

/// <summary>Request for a live contact lookup: the client (the Team page, which already holds
/// the member list) supplies the emails to resolve.</summary>
public sealed class MemberContactsRequestDto
{
    public long ProjectId { get; set; }
    public List<string> Emails { get; set; } = [];
}

/// <summary>
/// The Team page's contact chips, owned by this plugin (this data was served from core's
/// projects/{id}/members/contacts route before the plugin-architecture cutover). Member-gated;
/// lookups are live and bounded. A disabled plugin answers an empty list - chips just don't show.
/// </summary>
[ApiController]
[Authorize]
[Route("api/v1/mattermost")]
public sealed class ContactsController(
    IMemberContactProvider _contacts,
    IProjectAccess _access,
    IPluginGate _gate) : PluginControllerBase
{
    /// <summary>Upper bound on a single lookup - the Team page sends one email per member.</summary>
    private const int MaxEmails = 200;

    [HttpPost("contacts")]
    public async Task<IActionResult> GetContacts(MemberContactsRequestDto dto, CancellationToken ct)
    {
        if (!await _access.CanAccessAsync(dto.ProjectId, User))
        {
            return Forbid();
        }
        if (!_gate.IsEnabledForProject(this, dto.ProjectId))
        {
            return Ok(new List<MemberContactDto>()); // disabled = no chips, matching the old fan-out
        }

        var emails = dto.Emails
            .Where(e => !string.IsNullOrWhiteSpace(e))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .Take(MaxEmails)
            .ToList();

        var result = new List<MemberContactDto>();
        foreach (var contact in await _contacts.GetContactsAsync(emails, ct))
        {
            result.Add(new MemberContactDto
            {
                Provider = _contacts.Key,
                ProviderName = _contacts.DisplayName,
                Email = contact.Email,
                Handle = contact.Handle,
                Url = contact.Url,
            });
        }
        return Ok(result);
    }
}

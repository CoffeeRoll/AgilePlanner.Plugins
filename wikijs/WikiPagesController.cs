using AgilePlanner.Dtos.Planner;
using AgilePlanner.PluginSdk;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;

namespace AgilePlanner.Plugins.WikiJs;

/// <summary>A wiki page's canonical + edit URLs, as returned by page provisioning.
/// (Plugin-internal — this used to be the SDK's IWikiPageProvisioner vocabulary.)</summary>
public sealed record WikiPageLink(string Url, string EditUrl);

/// <summary>Wire shape of a provisioned page's links (same JSON the core endpoint served).</summary>
public sealed class WikiPageLinkDto
{
    public string Url { get; set; } = string.Empty;
    public string EditUrl { get; set; } = string.Empty;
}

/// <summary>Request for "Edit on Wiki.js": the client (the requirement editor, which holds the
/// document) supplies the content; the server resolves the requirement ref authoritatively
/// through the graph before linking.</summary>
public sealed class PublishRequirementPageDto
{
    public long ProjectId { get; set; }

    /// <summary>The requirement's display ref, e.g. "REQ-7" — validated and resolved server-side.</summary>
    public required string RequirementRef { get; set; }

    /// <summary>The project's key for the wiki path root; falls back to "project-{id}".</summary>
    public string? ProjectKey { get; set; }

    public required string Title { get; set; }
    public string Markdown { get; set; } = string.Empty;
}

/// <summary>
/// The "Edit on Wiki.js" flow, owned by this plugin (this route lived in core's
/// ResourcesController before the plugin-architecture cutover): ensure the page exists under
/// "{project-key}/requirements/req-{n}" seeded with the requirement's markdown, link it to the
/// requirement through the shared graph ("is documented by"), and return the page's URLs.
/// </summary>
[ApiController]
[Authorize]
[Route("api/v1/wikijs")]
public sealed partial class WikiPagesController(
    WikiJsResourceProvider _wiki,
    IPluginData<WikiJsPlugin> _data,
    IProjectAccess _access,
    IPluginGate _gate) : PluginControllerBase
{
    [GeneratedRegex(@"^[Rr][Ee][Qq]-\d{1,9}$")]
    private static partial Regex RequirementRefPattern();

    [HttpPost("requirement-page")]
    public async Task<IActionResult> PublishRequirementPage(PublishRequirementPageDto dto, CancellationToken ct)
    {
        if (!await _access.CanEditAsync(dto.ProjectId, User))
        {
            return Forbid();
        }
        if (!_gate.IsEnabledForProject(this, dto.ProjectId))
        {
            return BadRequest("The Wiki.js plugin is disabled for this project.");
        }
        // The ref becomes part of the wiki path — validate its shape, then resolve it through the
        // graph so a typo can't mint a page for a requirement that doesn't exist.
        if (!RequirementRefPattern().IsMatch(dto.RequirementRef))
        {
            return BadRequest("RequirementRef must look like REQ-7.");
        }
        var graph = _data.AsUser(User).Graph;
        if (await graph.ResolveAsync(dto.ProjectId, dto.RequirementRef, ct) is null)
        {
            return NotFound($"No requirement {dto.RequirementRef} in this project.");
        }

        // Pages live under a per-project root node so each project's requirements tree stays
        // organized in the wiki: {project-key}/requirements/req-{n}.
        var projectRoot = (string.IsNullOrWhiteSpace(dto.ProjectKey) ? $"project-{dto.ProjectId}" : dto.ProjectKey)
            .ToLowerInvariant();
        var path = $"{projectRoot}/requirements/{dto.RequirementRef.ToLowerInvariant()}";

        var page = await _wiki.EnsurePageAsync(
            path, $"{dto.RequirementRef.ToUpperInvariant()} {dto.Title}", dto.Markdown, ct);
        if (page is null)
        {
            return BadRequest("The Wiki.js integration is not configured or the wiki is unreachable.");
        }

        // Keep the graph linked; idempotent on repeat clicks. The subject resolves through the
        // requirement provider, so this plugin never touches core requirement data.
        await graph.AttachAsync(dto.ProjectId, dto.RequirementRef,
            new AttachResourceDto { Input = page.Url, Relation = "is documented by" }, ct);

        return Ok(new WikiPageLinkDto { Url = page.Url, EditUrl = page.EditUrl });
    }
}

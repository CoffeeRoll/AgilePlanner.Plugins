using AgilePlanner.Dtos.Planner;
using AgilePlanner.PluginSdk;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;

namespace AgilePlanner.Plugins.Gitea;

/// <summary>A repository from the source-control service (wire shape unchanged from when core
/// served this route; Provider keys the branch calls back to this plugin).</summary>
public sealed class RepositoryDto
{
    public string Provider { get; set; } = string.Empty;
    public string FullName { get; set; } = string.Empty;
    public string? DefaultBranch { get; set; }
    public string? HtmlUrl { get; set; }

    /// <summary>URL a CI agent would clone.</summary>
    public string? CloneUrl { get; set; }
}

/// <summary>Create a branch for a task ("create branch" dialog).</summary>
public sealed class CreateBranchDto
{
    public long ProjectId { get; set; }
    public string Provider { get; set; } = string.Empty;
    public string Repository { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public string FromBranch { get; set; } = string.Empty;

    /// <summary>When set (a work-item ref like "AGP-42"), the new branch is attached to that
    /// card as a reference — resolved through the graph, so this plugin never touches core
    /// card data. (Replaces the CardId the core-owned route used to take.)</summary>
    public string? CardRef { get; set; }
}

public sealed class CreatedBranchDto
{
    public string Name { get; set; } = string.Empty;
    public string? Url { get; set; }
}

/// <summary>
/// Source-control operations, owned by this plugin (these routes lived in core's ReposController
/// before the plugin-architecture cutover): list repositories/branches and create a branch for a
/// task — the Jira-style "create branch" flow. Repository visibility is that of the plugin's
/// configured credentials.
/// </summary>
[ApiController]
[Authorize]
[Route("api/v1/repos")]
public sealed class ReposController(
    IRepositoryProvider _repos,
    IPluginData<GiteaPlugin> _data,
    IProjectAccess _access,
    IPluginGate _gate) : PluginControllerBase
{
    [HttpGet]
    public async Task<IActionResult> GetRepositories([FromQuery] long projectId, CancellationToken ct)
    {
        if (!await _access.CanAccessAsync(projectId, User))
        {
            return Forbid();
        }
        if (!_gate.IsEnabledForProject(this, projectId))
        {
            return Ok(new List<RepositoryDto>()); // disabled = no repositories, matching the old fan-out
        }
        var result = new List<RepositoryDto>();
        foreach (var repo in await _repos.ListRepositoriesAsync(ct))
        {
            result.Add(new RepositoryDto
            {
                Provider = _repos.Key,
                FullName = repo.FullName,
                DefaultBranch = repo.DefaultBranch,
                HtmlUrl = repo.HtmlUrl,
                CloneUrl = repo.CloneUrl,
            });
        }
        return Ok(result);
    }

    [HttpGet("branches")]
    public async Task<IActionResult> GetBranches(
        [FromQuery] long projectId, [FromQuery] string provider, [FromQuery] string repo, CancellationToken ct)
    {
        if (!await _access.CanAccessAsync(projectId, User))
        {
            return Forbid();
        }
        if (provider != _repos.Key || !_gate.IsEnabledForProject(this, projectId))
        {
            return NotFound("No such repository provider is enabled for this project.");
        }
        return Ok(await _repos.ListBranchesAsync(repo, ct));
    }

    [HttpPost("branches")]
    public async Task<IActionResult> CreateBranch(CreateBranchDto dto, CancellationToken ct)
    {
        if (!await _access.CanEditAsync(dto.ProjectId, User))
        {
            return Forbid();
        }
        if (string.IsNullOrWhiteSpace(dto.Name) || string.IsNullOrWhiteSpace(dto.FromBranch))
        {
            return BadRequest("A branch name and a source branch are required.");
        }
        if (dto.Provider != _repos.Key || !_gate.IsEnabledForProject(this, dto.ProjectId))
        {
            return NotFound("No such repository provider is enabled for this project.");
        }

        var result = await _repos.CreateBranchAsync(dto.Repository, dto.Name.Trim(), dto.FromBranch, ct);
        if (result.Branch is null)
        {
            return BadRequest(result.Error ?? "The branch couldn't be created.");
        }

        // Link the branch to the task so it shows up in the card's references. The card ref
        // resolves through the graph's provider registry (core's card provider) — best-effort,
        // like before: a failed link never fails the created branch.
        if (!string.IsNullOrWhiteSpace(dto.CardRef) && result.Branch.Url is not null)
        {
            await _data.AsUser(User).Graph.AttachAsync(dto.ProjectId, dto.CardRef,
                new AttachResourceDto { Input = result.Branch.Url, Relation = "has branch" }, ct);
        }

        return Ok(new CreatedBranchDto { Name = result.Branch.Name, Url = result.Branch.Url });
    }
}

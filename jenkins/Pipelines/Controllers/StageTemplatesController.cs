using AgilePlanner.Dtos.Planner;
using AgilePlanner.Plugins.Jenkins.Pipelines.Data;
using AgilePlanner.PluginSdk;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using System.Threading.Tasks;

namespace AgilePlanner.Plugins.Jenkins.Pipelines.Controllers;

/// <summary>
/// The project's stage library: reusable pipeline stages. Served from the Pipelines
/// plugin at the same routes core used to own.
/// </summary>
[ApiController]
[Authorize]
[Route("api/v1/stagetemplates")]
public class StageTemplatesController(
    IStageTemplateService svc,
    IProjectAccess access,
    PluginReadiness<PipelinesDbContext> readiness) : PipelinesPluginController(readiness)
{
    [HttpGet]
    public async Task<IActionResult> GetByProject([FromQuery] long projectId)
    {
        if (Unready is { } unready)
        {
            return unready;
        }
        if (!await access.CanAccessAsync(projectId, User))
        {
            return Forbid();
        }
        return Ok(await svc.GetByProjectAsync(projectId));
    }

    [HttpPost]
    public async Task<IActionResult> Create(CreateStageTemplateDto dto)
    {
        if (Unready is { } unready)
        {
            return unready;
        }
        if (!await access.CanEditAsync(dto.ProjectId, User))
        {
            return Forbid();
        }
        return Ok(await svc.AddAsync(dto, CurrentUser));
    }

    [HttpPut("{id:long}")]
    public async Task<IActionResult> Update(long id, UpdateStageTemplateDto dto)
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
        if (!await access.CanEditAsync(projectId.Value, User))
        {
            return Forbid();
        }
        var updated = await svc.UpdateAsync(id, dto);
        return updated is null ? NotFound() : Ok(updated);
    }

    [HttpDelete("{id:long}")]
    public async Task<IActionResult> Delete(long id)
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
        if (!await access.CanEditAsync(projectId.Value, User))
        {
            return Forbid();
        }
        var deleted = await svc.DeleteAsync(id);
        return deleted ? NoContent() : NotFound();
    }
}

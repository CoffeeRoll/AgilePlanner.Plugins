using AgilePlanner.Dtos.Planner;
using AgilePlanner.Plugins.Jenkins.Pipelines.Data;
using AgilePlanner.PluginSdk;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using System.Threading;
using System.Threading.Tasks;

namespace AgilePlanner.Plugins.Jenkins.Pipelines.Controllers;

/// <summary>
/// The pipeline subject routes of the reference-graph API (list/attach a pipeline's references) —
/// owned by the Pipelines plugin at the exact paths core's ResourcesController used to serve, so
/// the frontend's generic ReferencesPanel keeps working unchanged.
/// </summary>
[ApiController]
[Authorize]
[Route("api/v1/resources/pipelines")]
public class PipelineResourcesController(
    IPipelineService svc,
    IProjectAccess access,
    PluginReadiness<PipelinesDbContext> readiness) : PipelinesPluginController(readiness)
{
    [HttpGet("{pipelineId:long}")]
    public async Task<IActionResult> GetForPipeline(long pipelineId, CancellationToken ct)
    {
        if (Unready is { } unready)
        {
            return unready;
        }
        var projectId = await svc.GetProjectIdAsync(pipelineId);
        if (projectId is null || !await access.CanAccessAsync(projectId.Value, User))
        {
            return Forbid();
        }
        return Ok(await svc.GetReferencesAsync(pipelineId, User, ct));
    }

    [HttpPost("{pipelineId:long}")]
    public async Task<IActionResult> AttachToPipeline(long pipelineId, AttachResourceDto dto, CancellationToken ct)
    {
        if (Unready is { } unready)
        {
            return unready;
        }
        var projectId = await svc.GetProjectIdAsync(pipelineId);
        if (projectId is null || !await access.CanEditAsync(projectId.Value, User))
        {
            return Forbid();
        }
        var created = await svc.AttachReferenceAsync(pipelineId, dto, User, ct);
        return created is null
            ? BadRequest("Nothing could resolve that input. Try a Jenkins/Gitea/Wiki.js URL, a ref like AGP-42 / REQ-7 / PL-3, or any http(s) link.")
            : Ok(created);
    }
}

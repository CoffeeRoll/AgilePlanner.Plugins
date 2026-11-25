using AgilePlanner.Dtos.Planner;
using AgilePlanner.Plugins.Jenkins.Pipelines.Data;
using AgilePlanner.PluginSdk;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;

namespace AgilePlanner.Plugins.Jenkins.Pipelines.Controllers;

/// <summary>
/// The pipeline CRUD + run API - served FROM the Pipelines plugin assembly (discovered via MVC
/// application parts) at ordinary API routes, so the frontend calls it as it would core.
/// Authorization goes through the SDK's <see cref="IProjectAccess"/> membership gates.
/// </summary>
[ApiController]
[Authorize]
[Route("api/v1/pipelines")]
public class PipelinesController(
    IPipelineService svc,
    IProjectAccess access,
    PluginReadiness<PipelinesDbContext> readiness) : PipelinesPluginController(readiness)
{
    [HttpGet]
    public async Task<IActionResult> GetByProject([FromQuery] long projectId, CancellationToken ct)
    {
        if (Unready is { } unready)
        {
            return unready;
        }
        if (!await access.CanAccessAsync(projectId, User))
        {
            return Forbid();
        }
        return Ok(await svc.GetByProjectAsync(projectId, User, ct));
    }

    /// <summary>
    /// Whether Jenkins reports builds back, so the pages know they may poll less.
    /// </summary>
    [HttpGet("build-notices")]
    public async Task<IActionResult> BuildNoticesStatus([FromServices] IPluginSettings<JenkinsPlugin> settings, CancellationToken ct) =>
        Ok(new BuildNoticesStatusDto { Enabled = !string.IsNullOrWhiteSpace(await settings.GetAsync("callbackUrl", ct: ct)) });

    [HttpGet("{id:long}")]
    public async Task<IActionResult> Get(long id)
    {
        if (Unready is { } unready)
        {
            return unready;
        }
        var dto = await svc.GetDtoAsync(id);
        if (dto is null)
        {
            return NotFound();
        }
        if (!await access.CanAccessAsync(dto.ProjectId, User))
        {
            return Forbid();
        }
        return Ok(dto);
    }

    [HttpPost]
    public async Task<IActionResult> Create(CreatePipelineDto dto)
    {
        if (Unready is { } unready)
        {
            return unready;
        }
        if (!await access.CanEditAsync(dto.ProjectId, User))
        {
            return Forbid();
        }
        var created = await svc.AddAsync(dto, CurrentUser);
        return CreatedAtAction(nameof(Get), new { id = created.Id }, created);
    }

    [HttpPut("{id:long}")]
    public async Task<IActionResult> Update(long id, UpdatePipelineDto dto)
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

    /// <summary>
    /// Runs the pipeline on its OWN CI job: the runner provisions the pipeline's
    /// dedicated job (creating it if needed), syncs the definition onto it, and triggers it,
    /// so every pipeline keeps an independent run history in the CI service. The job is then
    /// auto-attached as this pipeline's reference and remembered, so its status and "Open in CI"
    /// resolve per-pipeline. 200 with a result payload; 400 when no CI runner is available.
    /// </summary>
    [HttpPost("{id:long}/run")]
    public async Task<IActionResult> Run(
        long id,
        [FromServices] IPipelineRunner runner,
        [FromServices] IPluginGate gate,
        [FromServices] ILiveNotices<JenkinsPlugin> notices,
        CancellationToken ct)
    {
        if (Unready is { } unready)
        {
            return unready;
        }
        var pipeline = await svc.GetDtoAsync(id);
        if (pipeline is null)
        {
            return NotFound();
        }
        if (!await access.CanEditAsync(pipeline.ProjectId, User))
        {
            return Forbid();
        }
        // Honor this plugin's own enable/disable switch for the runnable action. The runner lives
        // in this same plugin, so one gate check covers both; an unconfigured Jenkins reports
        // itself in the runner's result message.
        if (!gate.IsEnabledForProject(this, pipeline.ProjectId))
        {
            return Invalid(JenkinsErrors.DisabledForProject());
        }

        // All services share the Keycloak SSO, so the caller's own bearer token rides along:
        // a CI service configured against the same realm records the run as that user. The
        // definition and identity ride along too - the runner ensures the pipeline's job exists,
        // syncs the stages edited here onto it, then triggers it.
        var authorization = Request.Headers.Authorization.ToString();
        var context = new PipelineRunContext
        {
            UserName = CurrentUser,
            UserAccessToken = authorization.StartsWith("Bearer ", System.StringComparison.OrdinalIgnoreCase)
                ? authorization["Bearer ".Length..]
                : null,
            Definition = pipeline.Definition,
            ProjectId = pipeline.ProjectId,
            PipelineNumber = pipeline.Number,
        };

        var result = await runner.ProvisionAndRunAsync(context, ct);

        // Remember the pipeline's own job and attach it as a reference, so its status and
        // "Open in CI" become per-pipeline. Attaching resolves the job (populating its status);
        // prefer the canonical ref url so browse enrichment matches it exactly.
        if (!string.IsNullOrWhiteSpace(result.Url))
        {
            var link = await svc.AttachReferenceAsync(
                id, new AttachResourceDto { Input = result.Url }, User, ct);
            await svc.SetJobUrlAsync(id, link?.Resource.Url ?? result.Url);
        }

        // Everyone else with the pipelines open sees it building at once, rather than at their
        // next poll.
        if (result.Started)
        {
            notices.Changed(pipeline.ProjectId, PipelineLiveTopics.Run, id.ToString(System.Globalization.CultureInfo.InvariantCulture));
        }

        return Ok(new PipelineRunResultDto
        {
            Started = result.Started,
            Message = result.Message?.Detail,
            MessageCoded = result.Message is { } message ? JenkinsRunMessages.ToDto(message) : null,
            Url = result.Url,
        });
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

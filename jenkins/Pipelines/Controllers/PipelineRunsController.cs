using AgilePlanner.PluginSdk;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;

namespace AgilePlanner.Plugins.Jenkins.Pipelines.Controllers;

/// <summary>
/// Reading a pipeline's CI runs, so the stages can be watched without leaving the app.
/// </summary>
/// <remarks>
/// Read-only by design (Specs/PipelineEditor.md, "Live run visibility"). Approving input, aborting
/// and replaying stay in Jenkins, where the UI is better and where getting permissions subtly
/// wrong has real consequences.
///
/// Nothing here is stored. Jenkins owns the runs and is online, so these read through. The one
/// thing worth persisting later is a trigger record - who pressed Run and when - because that is
/// the only part that cannot be recovered from Jenkins afterwards.
/// </remarks>
[ApiController]
[Authorize]
[Route("api/v1/pipelines/{id:long}/runs")]
public sealed class PipelineRunsController(
    IPipelineService _pipelines,
    IProjectAccess _access,
    WorkflowApiClient _ci) : ControllerBase
{
    /// <summary>
    /// Recent runs, newest first, without stage detail.
    /// </summary>
    [HttpGet]
    public async Task<IActionResult> List(long id, CancellationToken ct)
    {
        if (await Resolve(id) is not { } resolved)
        {
            return await Denied(id);
        }
        var (jobUrl, _) = resolved;

        if (jobUrl is null)
        {
            return Ok(new PipelineRunsDto { NotLinked = true });
        }

        var fetch = await _ci.GetRunsAsync(jobUrl, CallerToken, ct);
        if (fetch is { NotSupported: true })
        {
            return Ok(new PipelineRunsDto { StageDetailUnavailable = true });
        }
        if (fetch.Body is null)
        {
            return Ok(Unavailable(fetch));
        }

        return Ok(new PipelineRunsDto
        {
            Runs = WorkflowApiReader.ReadRuns(fetch.Body, jobUrl),
        });
    }

    /// <summary>
    /// One run, with its stages. This is what the stage strip renders.
    /// </summary>
    [HttpGet("{number:int}")]
    public async Task<IActionResult> Get(long id, int number, CancellationToken ct)
    {
        if (await Resolve(id) is not { } resolved)
        {
            return await Denied(id);
        }
        var (jobUrl, _) = resolved;

        if (jobUrl is null)
        {
            return Ok(new PipelineRunsDto { NotLinked = true });
        }

        var fetch = await _ci.GetRunAsync(jobUrl, number, CallerToken, ct);
        if (fetch is { NotSupported: true })
        {
            return Ok(new PipelineRunsDto { StageDetailUnavailable = true });
        }
        if (fetch.Body is null)
        {
            return Ok(Unavailable(fetch));
        }

        var run = WorkflowApiReader.ReadRun(fetch.Body, jobUrl);
        return Ok(new PipelineRunsDto
        {
            Runs = run is null ? [] : [run],
        });
    }

    /// <summary>
    /// One stage's log, as plain text: its steps' logs, in order.
    /// </summary>
    /// <remarks>
    /// Read from the steps because the stage node's own log is empty. It used to be read from the
    /// stage, and the page showed Jenkins's reply about the empty log in place of any output.
    /// </remarks>
    [HttpGet("{number:int}/stages/{stageId}/log")]
    public async Task<IActionResult> StageLog(long id, int number, string stageId, CancellationToken ct)
    {
        if (await Resolve(id) is not { } resolved)
        {
            return await Denied(id);
        }
        var (jobUrl, _) = resolved;
        if (jobUrl is null)
        {
            return NotFound();
        }

        var stage = await _ci.GetStageAsync(jobUrl, number, stageId, CallerToken, ct);
        if (stage.Body is null)
        {
            return NoLog(stage);
        }

        var steps = await Task.WhenAll(WorkflowApiReader.ReadStepIds(stage.Body)
            .Select(stepId => _ci.GetStepLogAsync(jobUrl, number, stepId, CallerToken, ct)));
        if (steps.FirstOrDefault(step => step.Body is null) is { } failed)
        {
            return NoLog(failed);
        }

        var text = string.Concat(steps.Select(step => WorkflowApiReader.ReadLogText(step.Body!)));
        return Ok(new { text, unavailable = (string?)null, unavailableCoded = (AgilePlanner.Dtos.MessageDto?)null });
    }

    /// <summary>
    /// A log that could not be read. An ordinary outcome mid-run, so it reads as empty rather
    /// than as an error the user has to interpret.
    /// </summary>
    private OkObjectResult NoLog(WorkflowApiClient.Fetch fetch) => Ok(new
    {
        text = "",
        unavailable = fetch.Unavailable?.Detail,
        unavailableCoded = fetch.Unavailable is { } reason ? JenkinsRunMessages.ToDto(reason) : null,
    });

    /// <summary>
    /// The pipeline's job URL, once the caller is known to be allowed to see it.
    /// Null result means refuse; a null jobUrl inside the result means "not linked".
    /// </summary>
    private async Task<(string? JobUrl, long ProjectId)?> Resolve(long id)
    {
        var pipeline = await _pipelines.GetDtoAsync(id);
        if (pipeline is null)
        {
            return null;
        }
        // Read access, not edit: watching a run is not changing one.
        return await _access.CanAccessAsync(pipeline.ProjectId, User)
            ? (pipeline.JobUrl, pipeline.ProjectId)
            : null;
    }

    /// <summary>
    /// 404 for a pipeline that does not exist, 403 when it does and the caller cannot see
    /// it. Kept apart so a refusal does not disclose which pipelines exist.
    /// </summary>
    private async Task<IActionResult> Denied(long id) =>
        await _pipelines.GetDtoAsync(id) is null ? NotFound() : Forbid();

    /// <summary>
    /// The stated empty state when CI could not be read: why, in English and coded.
    /// </summary>
    private static PipelineRunsDto Unavailable(WorkflowApiClient.Fetch fetch) => new()
    {
        Unavailable = fetch.Unavailable?.Detail,
        UnavailableCoded = fetch.Unavailable is { } reason ? JenkinsRunMessages.ToDto(reason) : null,
    };

    /// <summary>
    /// The caller's own bearer token, forwarded so Jenkins answers as them.
    /// </summary>
    private string? CallerToken
    {
        get
        {
            var header = Request.Headers.Authorization.ToString();
            return header.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase)
                ? header["Bearer ".Length..]
                : null;
        }
    }
}

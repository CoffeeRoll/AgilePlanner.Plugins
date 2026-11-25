using AgilePlanner.PluginSdk;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace AgilePlanner.Plugins.Jenkins.Pipelines.Controllers;

/// <summary>
/// Where Jenkins' Notification plugin posts each build's phases (see <see cref="BuildNotices"/>).
/// </summary>
/// <remarks>
/// Anonymous, because Jenkins has no AgilePlanner sign-in. The token in the address is the whole
/// of the check: it names the project, signed by this deployment, and all a valid one can do is
/// make that project's pipelines pages reload. What Jenkins sends is not read: the pages read the
/// build from Jenkins themselves, with the reader's own token, as they always have.
/// </remarks>
[ApiController]
[AllowAnonymous]
[Route("api/v1/pipelines/build-notices")]
public class BuildNoticesController(BuildNotices _buildNotices, ILiveNotices<JenkinsPlugin> _notices) : ControllerBase
{
    [HttpPost("{token}")]
    public IActionResult Post(string token)
    {
        if (_buildNotices.ProjectFor(token) is not long projectId)
        {
            return NotFound();
        }
        _notices.Changed(projectId, PipelineLiveTopics.Run);
        return NoContent();
    }
}

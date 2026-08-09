using AgilePlanner.Dtos.Planner;
using AgilePlanner.Plugins.Jenkins.Pipelines.Data;
using AgilePlanner.PluginSdk;
using Microsoft.Extensions.Logging;
using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Threading;
using System.Threading.Tasks;

namespace AgilePlanner.Plugins.Jenkins.Pipelines;

public interface IPipelineService
{
    Task<long?> GetProjectIdAsync(long id);
    Task<PipelineDto?> GetDtoAsync(long id);
    Task<IReadOnlyList<PipelineDto>> GetByProjectAsync(long projectId, ClaimsPrincipal user, CancellationToken ct = default);
    Task<PipelineDto> AddAsync(CreatePipelineDto dto, string createdBy);
    Task<PipelineDto?> UpdateAsync(long id, UpdatePipelineDto dto);

    /// <summary>Records the browser URL of the pipeline's OWN provisioned CI job (set once,
    /// on its first run) so its status and "Open in CI" resolve per-pipeline.</summary>
    Task SetJobUrlAsync(long id, string jobUrl);

    Task<bool> DeleteAsync(long id);

    /// <summary>The pipeline's references (both edge directions) from the shared graph.</summary>
    Task<IReadOnlyList<ResourceLinkDto>> GetReferencesAsync(long id, ClaimsPrincipal user, CancellationToken ct);

    /// <summary>Resolves the input and links it to the pipeline's graph node; null when nothing
    /// could resolve it (or the pipeline doesn't exist). Idempotent.</summary>
    Task<ResourceLinkDto?> AttachReferenceAsync(
        long id, AttachResourceDto dto, ClaimsPrincipal user, CancellationToken ct);
}

/// <summary>
/// Pipeline definitions (Jenkinsfiles) as first-class project artifacts — owned entirely by this
/// plugin (own schema, own controllers). Pipelines join the shared reference graph through
/// <see cref="IPluginData{TPlugin}"/> (subject uri "agileplanner://pipeline/{id}"), which is also
/// how the browse list reads each pipeline's own CI-job status.
/// </summary>
/// <remarks>Graph-touching methods take the caller's principal: access is checked per call against
/// the acting user, so there is no ambient caller to get it wrong.</remarks>
public class PipelineService(
    IPipelineRepository _pipelines,
    IPluginData<JenkinsPlugin> _data,
    ILogger<PipelineService> _logger) : IPipelineService
{
    /// <summary>Starter declarative Jenkinsfile for new pipelines.</summary>
    public const string DefaultDefinition =
        """
        pipeline {
            agent any

            stages {
                stage('Checkout') {
                    steps {
                        checkout scm
                    }
                }
                stage('Build') {
                    steps {
                        echo 'Building...'
                    }
                }
                stage('Test') {
                    steps {
                        echo 'Testing...'
                    }
                }
            }
        }
        """;

    /// <summary>How long a pipeline job's cached CI status is trusted before a browse read
    /// re-resolves it against the CI service. In-progress ("building") jobs ignore the TTL and
    /// always re-resolve so a finishing build flips to its result without a manual refresh.</summary>
    private static readonly TimeSpan StatusTtl = TimeSpan.FromSeconds(10);

    private static string SubjectUri(long pipelineId) => $"agileplanner://pipeline/{pipelineId}";

    public async Task<long?> GetProjectIdAsync(long id)
        => (await _pipelines.GetByIdAsync(id))?.ProjectId;

    public async Task<PipelineDto?> GetDtoAsync(long id)
    {
        var pipeline = await _pipelines.GetByIdAsync(id);
        return pipeline is null ? null : ToDto(pipeline);
    }

    public async Task<IReadOnlyList<PipelineDto>> GetByProjectAsync(
        long projectId, ClaimsPrincipal user, CancellationToken ct = default)
    {
        var pipelines = await _pipelines.GetByProjectAsync(projectId);
        if (pipelines.Count == 0)
        {
            return [];
        }

        // Each pipeline's OWN provisioned job, matched by its stored job url — every pipeline runs
        // an independent job, so its status is its own. Pipelines never run through provisioning
        // show "not run yet" until their first Run creates and links their job.
        var ownUrls = pipelines.Where(p => p.JobUrl != null).Select(p => p.JobUrl!).ToList();
        var ownJobs = ownUrls.Count > 0
            ? await FreshRefsByUrlAsync(_data.AsUser(user).Graph, projectId, ownUrls, ct)
            : new Dictionary<string, ResourceRefDto>();

        return pipelines.Select(p =>
        {
            var dto = ToDto(p);
            if (p.JobUrl is not null && ownJobs.TryGetValue(p.JobUrl, out var job))
            {
                dto.LastRunStatus = job.Status;
                dto.LastRunUrl = job.Url ?? p.JobUrl;
                dto.LastRunSyncedAt = job.LastSyncedAt;
            }
            else if (p.JobUrl is not null)
            {
                // Job provisioned but its ref hasn't synced yet — still enable "Open in CI".
                dto.LastRunUrl = p.JobUrl;
            }
            return dto;
        }).ToList();
    }

    /// <summary>Batched job-ref lookup plus the freshness pass: refs that are in-progress or older
    /// than <see cref="StatusTtl"/> are re-resolved through their provider so the list (and the
    /// client's poll while a build runs) reflect the latest build. Resilient — a CI hiccup on one
    /// job leaves its last-known status rather than failing the whole list.</summary>
    /// <remarks>
    /// Status is DECORATION; the list of pipelines is the function. So a denied <c>graph:read</c> —
    /// the plugin's capabilities not approved yet, or withheld for this project — degrades to "no
    /// status shown" rather than taking the whole page down with it. Refusing a read the caller
    /// never explicitly asked for is not a reason to show them nothing.
    /// </remarks>
    private async Task<Dictionary<string, ResourceRefDto>> FreshRefsByUrlAsync(
        IGraphData graph, long projectId, IReadOnlyCollection<string> urls, CancellationToken ct)
    {
        Dictionary<string, ResourceRefDto> refs;
        try
        {
            refs = new Dictionary<string, ResourceRefDto>(await graph.GetRefsByUrlsAsync(projectId, urls, ct));
        }
        catch (PluginAccessDeniedException ex)
        {
            _logger.LogDebug("Pipeline status enrichment skipped: {Message}", ex.Message);
            return [];
        }

        var now = DateTime.UtcNow;
        foreach (var (url, job) in refs.ToList())
        {
            var building = string.Equals(job.Status, "building", StringComparison.OrdinalIgnoreCase);
            if (!building && job.LastSyncedAt is { } synced && now - synced < StatusTtl)
            {
                continue; // fresh enough
            }
            try
            {
                var fresh = await graph.RefreshAsync(job.Id, ct);
                if (fresh is not null)
                {
                    refs[url] = fresh;
                }
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                _logger.LogDebug("Pipeline job status refresh failed for ref {RefId}: {Message}", job.Id, ex.Message);
            }
        }
        return refs;
    }

    public async Task<PipelineDto> AddAsync(CreatePipelineDto dto, string createdBy)
    {
        var pipeline = await _pipelines.AddAsync(new Pipeline
        {
            ProjectId = dto.ProjectId,
            Number = await _pipelines.GetMaxNumberAsync(dto.ProjectId) + 1,
            Name = dto.Name.Trim(),
            Definition = string.IsNullOrWhiteSpace(dto.Definition) ? DefaultDefinition : dto.Definition,
            CreatedAt = DateTime.UtcNow,
            UpdatedAt = DateTime.UtcNow,
            CreatedByName = createdBy,
        });

        _logger.LogInformation("Created pipeline PL-{Number} in project {ProjectId}",
            pipeline.Number, pipeline.ProjectId);
        return ToDto(pipeline);
    }

    public async Task<PipelineDto?> UpdateAsync(long id, UpdatePipelineDto dto)
    {
        var pipeline = await _pipelines.GetByIdAsync(id);
        if (pipeline is null)
        {
            return null;
        }

        pipeline.Name = dto.Name.Trim();
        pipeline.Definition = dto.Definition;
        pipeline.UpdatedAt = DateTime.UtcNow;

        return ToDto(await _pipelines.UpdateAsync(pipeline));
    }

    public async Task SetJobUrlAsync(long id, string jobUrl)
    {
        var pipeline = await _pipelines.GetByIdAsync(id);
        if (pipeline is null || pipeline.JobUrl == jobUrl)
        {
            return;
        }
        pipeline.JobUrl = jobUrl;
        await _pipelines.UpdateAsync(pipeline);
    }

    public Task<bool> DeleteAsync(long id) => _pipelines.DeleteAsync(id);

    public async Task<IReadOnlyList<ResourceLinkDto>> GetReferencesAsync(
        long id, ClaimsPrincipal user, CancellationToken ct)
    {
        var pipeline = await _pipelines.GetByIdAsync(id);
        return pipeline is null
            ? []
            : await _data.AsUser(user).Graph.GetForSubjectAsync(pipeline.ProjectId, SubjectUri(id), ct);
    }

    public async Task<ResourceLinkDto?> AttachReferenceAsync(
        long id, AttachResourceDto dto, ClaimsPrincipal user, CancellationToken ct)
    {
        var pipeline = await _pipelines.GetByIdAsync(id);
        if (pipeline is null)
        {
            return null;
        }
        return await _data.AsUser(user).Graph.AttachAsync(
            pipeline.ProjectId, PipelineResourceProvider.Describe(pipeline), dto, ct);
    }

    internal static PipelineDto ToDto(Pipeline p) => new()
    {
        Id = p.Id,
        ProjectId = p.ProjectId,
        Number = p.Number,
        RefCode = $"PL-{p.Number}",
        Name = p.Name,
        Definition = p.Definition,
        CreatedAt = p.CreatedAt,
        UpdatedAt = p.UpdatedAt,
        CreatedByName = p.CreatedByName,
    };
}

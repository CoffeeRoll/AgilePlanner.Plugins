using AgilePlanner.Dtos.Planner;
using AgilePlanner.Plugins.Jenkins.Pipelines.Data;
using Microsoft.Extensions.Logging;
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using System.Threading.Tasks;

namespace AgilePlanner.Plugins.Jenkins.Pipelines;

public interface IStageTemplateService
{
    Task<long?> GetProjectIdAsync(long id);
    Task<IReadOnlyList<StageTemplateDto>> GetByProjectAsync(long projectId);
    Task<StageTemplateDto> AddAsync(CreateStageTemplateDto dto, string createdBy);
    Task<StageTemplateDto?> UpdateAsync(long id, UpdateStageTemplateDto dto);
    Task<bool> DeleteAsync(long id);
}

/// <summary>
/// The project's stage library: reusable pipeline stages shared across pipelines.
/// </summary>
public partial class StageTemplateService(
    IStageTemplateRepository _templates,
    IPipelineRepository _pipelines,
    ILogger<StageTemplateService> _logger) : IStageTemplateService
{
    /// <summary>
    /// The "// shared: ST-n" marker generated into a Jenkinsfile for a linked stage.
    /// </summary>
    [GeneratedRegex(@"//\s*shared:\s*(ST-\d+)")]
    private static partial Regex SharedStageMarker();

    public async Task<long?> GetProjectIdAsync(long id)
        => (await _templates.GetByIdAsync(id))?.ProjectId;

    public async Task<IReadOnlyList<StageTemplateDto>> GetByProjectAsync(long projectId)
    {
        var templates = await _templates.GetByProjectAsync(projectId);

        // "Used by N pipelines": count DISTINCT pipelines whose Jenkinsfile references each stage's
        // ST-n marker (a definition scan - the link is a marker, not an FK).
        var usage = new Dictionary<string, int>();
        foreach (var pipeline in await _pipelines.GetByProjectAsync(projectId))
        {
            foreach (var refCode in SharedStageMarker().Matches(pipeline.Definition)
                         .Select(m => m.Groups[1].Value)
                         .Distinct())
            {
                usage[refCode] = usage.GetValueOrDefault(refCode) + 1;
            }
        }

        return templates.Select(t =>
        {
            var dto = ToDto(t);
            dto.UsedByPipelineCount = usage.GetValueOrDefault(dto.RefCode);
            return dto;
        }).ToList();
    }

    public async Task<StageTemplateDto> AddAsync(CreateStageTemplateDto dto, string createdBy)
    {
        var template = await _templates.AddAsync(new PipelineStageTemplate
        {
            ProjectId = dto.ProjectId,
            Number = await _templates.GetMaxNumberAsync(dto.ProjectId) + 1,
            Name = dto.Name.Trim(),
            StepsJson = dto.StepsJson,
            CreatedAt = DateTime.UtcNow,
            UpdatedAt = DateTime.UtcNow,
            CreatedByName = createdBy,
        });

        _logger.LogInformation("Created stage template ST-{Number} in project {ProjectId}",
            template.Number, template.ProjectId);
        return ToDto(template);
    }

    public async Task<StageTemplateDto?> UpdateAsync(long id, UpdateStageTemplateDto dto)
    {
        var template = await _templates.GetByIdAsync(id);
        if (template is null)
        {
            return null;
        }

        template.Name = dto.Name.Trim();
        template.StepsJson = dto.StepsJson;
        template.UpdatedAt = DateTime.UtcNow;

        return ToDto(await _templates.UpdateAsync(template));
    }

    public Task<bool> DeleteAsync(long id) => _templates.DeleteAsync(id);

    private static StageTemplateDto ToDto(PipelineStageTemplate t) => new()
    {
        Id = t.Id,
        ProjectId = t.ProjectId,
        Number = t.Number,
        RefCode = $"ST-{t.Number}",
        Name = t.Name,
        StepsJson = t.StepsJson,
        CreatedAt = t.CreatedAt,
        UpdatedAt = t.UpdatedAt,
        CreatedByName = t.CreatedByName,
    };
}

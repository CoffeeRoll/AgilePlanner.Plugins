using AgilePlanner.Plugins.Jenkins.Pipelines.Data;
using AgilePlanner.PluginSdk;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;

namespace AgilePlanner.Plugins.Jenkins.Pipelines;

/// <summary>
/// Resolves pipeline definitions by their "PL-3" ref (same project), making pipelines
/// first-class graph nodes: work items reference the pipeline that delivers them, and the
/// pipeline references the Jenkins job that runs it. Lives in the Pipelines plugin — the host
/// discovers it through the normal IResourceProvider registration, no core code involved.
/// </summary>
public partial class PipelineResourceProvider(IPipelineRepository _pipelines) : IResourceProvider
{
    public const string ProviderKey = "pipeline";

    [GeneratedRegex(@"^[Pp][Ll]-(\d{1,9})$")]
    private static partial Regex RefPattern();

    public string Key => ProviderKey;
    public string DisplayName => "Pipeline";
    public int Priority => 13;
    public IReadOnlyList<string> Kinds => ["pipeline"];
    public string InputHint => "A pipeline ref like PL-3 (same project)";

    public bool CanResolve(string input) => RefPattern().IsMatch(input);

    public async Task<ResourceDescriptor?> ResolveAsync(string input, long projectId, CancellationToken ct)
    {
        var match = RefPattern().Match(input);
        if (!match.Success)
        {
            return null;
        }
        var pipeline = await _pipelines.GetByNumberAsync(projectId, int.Parse(match.Groups[1].Value));
        return pipeline is null ? null : Describe(pipeline);
    }

    public async Task<ResourceDescriptor?> RefreshAsync(ResourceRefSnapshot current, CancellationToken ct)
    {
        if (!long.TryParse(current.ExternalId, out var id))
        {
            return null;
        }
        var pipeline = await _pipelines.GetByIdAsync(id);
        if (pipeline is null)
        {
            return new ResourceDescriptor
            {
                Provider = ProviderKey,
                Kind = "pipeline",
                Uri = current.Uri,
                Title = current.Title,
                ExternalId = current.ExternalId,
                Status = "missing",
                Synced = true,
            };
        }
        return Describe(pipeline);
    }

    public async Task<IReadOnlyList<ResourceSearchHit>> SearchAsync(string query, long projectId, CancellationToken ct)
    {
        var term = query.Trim();
        var all = await _pipelines.GetByProjectAsync(projectId);
        return all
            .Where(p =>
                p.Name.Contains(term, System.StringComparison.OrdinalIgnoreCase) ||
                $"PL-{p.Number}".Contains(term, System.StringComparison.OrdinalIgnoreCase))
            .Take(5)
            .Select(p => new ResourceSearchHit { Input = $"PL-{p.Number}", Descriptor = Describe(p) })
            .ToList();
    }

    internal static ResourceDescriptor Describe(Pipeline pipeline) => new()
    {
        Provider = ProviderKey,
        Kind = "pipeline",
        Uri = $"agileplanner://pipeline/{pipeline.Id}",
        Title = $"PL-{pipeline.Number} · {pipeline.Name}",
        ExternalId = pipeline.Id.ToString(),
        Status = null,
        Synced = true,
    };
}

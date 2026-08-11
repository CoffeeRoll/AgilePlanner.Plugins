using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;

namespace AgilePlanner.Plugins.Jenkins.Pipelines;

/// <summary>
/// Turns Jenkins Workflow API JSON into <see cref="PipelineRunDto"/>.
/// </summary>
/// <remarks>
/// Parsing is separated from fetching so it can be tested against captured payloads without a
/// Jenkins, a container, or a network. The shapes below are what <c>pipeline-stage-view</c> emits
/// from <c>wfapi/runs</c> and <c>wfapi/describe</c>.
///
/// Everything here is defensive on purpose. This reads a third-party server's JSON over a network,
/// across versions nobody pinned, and the failure it must never produce is an exception that takes
/// down a page whose main job is to keep working when CI does not. Missing fields degrade; they do
/// not throw.
/// </remarks>
public static class WorkflowApiReader
{
    /// <summary>Parses a <c>wfapi/runs</c> payload: an array of runs, newest first, without
    /// stages.</summary>
    public static IReadOnlyList<PipelineRunDto> ReadRuns(string json, string? jobUrl = null)
    {
        if (!TryParse(json, out var root) || root.ValueKind != JsonValueKind.Array)
        {
            return [];
        }

        var runs = new List<PipelineRunDto>();
        foreach (var element in root.EnumerateArray())
        {
            if (ReadRun(element, jobUrl) is { } run)
            {
                runs.Add(run);
            }
        }
        return runs;
    }

    /// <summary>Parses a <c>wfapi/describe</c> payload: one run, with its stages.</summary>
    public static PipelineRunDto? ReadRun(string json, string? jobUrl = null) =>
        TryParse(json, out var root) ? ReadRun(root, jobUrl) : null;

    private static PipelineRunDto? ReadRun(JsonElement element, string? jobUrl)
    {
        if (element.ValueKind != JsonValueKind.Object)
        {
            return null;
        }

        // Jenkins reports the build number as "id", as a string.
        if (!TryReadInt(element, "id", out var number))
        {
            return null;
        }

        var status = RunStatusMap.FromWorkflowApi(ReadString(element, "status"));
        var stages = ReadStages(element);

        return new PipelineRunDto
        {
            Number = number,
            Status = status,
            StartedAt = ReadStartTime(element),
            DurationMs = ReadLong(element, "durationMillis"),
            IsLive = status.IsLive(),
            Url = jobUrl is null ? null : $"{jobUrl.TrimEnd('/')}/{number}/",
            Stages = stages,
        };
    }

    private static IReadOnlyList<PipelineRunStageDto> ReadStages(JsonElement run)
    {
        if (!run.TryGetProperty("stages", out var stages) || stages.ValueKind != JsonValueKind.Array)
        {
            return [];
        }

        var result = new List<PipelineRunStageDto>();
        foreach (var stage in stages.EnumerateArray())
        {
            if (stage.ValueKind != JsonValueKind.Object)
            {
                continue;
            }

            var id = ReadString(stage, "id");
            var name = ReadString(stage, "name");
            if (string.IsNullOrWhiteSpace(id) || string.IsNullOrWhiteSpace(name))
            {
                // A stage we cannot identify or label is not renderable, and inventing an id
                // would produce a log link that fetches somebody else's output.
                continue;
            }

            var status = RunStatusMap.FromWorkflowApi(ReadString(stage, "status"));
            result.Add(new PipelineRunStageDto
            {
                Id = id!,
                Name = name!,
                Status = status,
                DurationMs = ReadLong(stage, "durationMillis"),
                // A stage that never executed has nothing to show, so the UI should not offer
                // a click that comes back empty.
                HasLog = status is not (RunStatus.Skipped or RunStatus.Pending),
            });
        }
        return result;
    }

    /// <summary>Jenkins sends epoch milliseconds as <c>startTimeMillis</c>.</summary>
    private static DateTimeOffset? ReadStartTime(JsonElement element)
    {
        var millis = ReadLong(element, "startTimeMillis");
        return millis > 0 ? DateTimeOffset.FromUnixTimeMilliseconds(millis) : null;
    }

    private static bool TryParse(string json, out JsonElement root)
    {
        root = default;
        if (string.IsNullOrWhiteSpace(json))
        {
            return false;
        }
        try
        {
            root = JsonDocument.Parse(json).RootElement.Clone();
            return true;
        }
        catch (JsonException)
        {
            // Jenkins answering with an HTML error page is a normal failure, not an exceptional
            // one: it happens whenever a proxy or a login page sits in front of it.
            return false;
        }
    }

    private static string? ReadString(JsonElement element, string name) =>
        element.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String
            ? value.GetString()
            : null;

    private static long ReadLong(JsonElement element, string name)
    {
        if (!element.TryGetProperty(name, out var value))
        {
            return 0;
        }
        return value.ValueKind switch
        {
            JsonValueKind.Number when value.TryGetInt64(out var number) => number,
            JsonValueKind.String when long.TryParse(value.GetString(), out var parsed) => parsed,
            _ => 0,
        };
    }

    private static bool TryReadInt(JsonElement element, string name, out int result)
    {
        result = 0;
        if (!element.TryGetProperty(name, out var value))
        {
            return false;
        }
        return value.ValueKind switch
        {
            JsonValueKind.Number => value.TryGetInt32(out result),
            // wfapi sends the build number as a string, which is the whole reason this is not
            // a plain GetInt32.
            JsonValueKind.String => int.TryParse(value.GetString(), out result),
            _ => false,
        };
    }
}

using System;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Text.Json;
using System.Text.RegularExpressions;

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
public static partial class WorkflowApiReader
{
    /// <summary>
    /// Parses a <c>wfapi/runs</c> payload: an array of runs, newest first, without
    /// stages.
    /// </summary>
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

    /// <summary>
    /// Parses a <c>wfapi/describe</c> payload: one run, with its stages.
    /// </summary>
    public static PipelineRunDto? ReadRun(string json, string? jobUrl = null) =>
        TryParse(json, out var root) ? ReadRun(root, jobUrl) : null;

    /// <summary>
    /// The ids of a stage's steps, in order, from a <c>execution/node/{stageId}/wfapi/describe</c>
    /// payload.
    /// </summary>
    /// <remarks>
    /// What a stage printed is in its steps' logs: the stage node's own log is always empty. Only
    /// numeric ids are returned, as Jenkins gives them, since each goes into a URL.
    /// </remarks>
    public static IReadOnlyList<string> ReadStepIds(string json)
    {
        if (!TryParse(json, out var root)
            || root.ValueKind != JsonValueKind.Object
            || !root.TryGetProperty("stageFlowNodes", out var nodes)
            || nodes.ValueKind != JsonValueKind.Array)
        {
            return [];
        }

        return nodes.EnumerateArray()
            .Where(node => node.ValueKind == JsonValueKind.Object)
            .Select(node => ReadString(node, "id"))
            .OfType<string>()
            .Where(id => id.Length > 0 && id.All(char.IsAsciiDigit))
            .ToList();
    }

    /// <summary>
    /// One step's log as plain text, from an <c>execution/node/{id}/wfapi/log</c> payload.
    /// </summary>
    /// <remarks>
    /// Jenkins sends the text as HTML: escaped, with console annotations as markup, such as a link
    /// around a URL. Shown as it came, "a &amp;lt; b" reached the page in place of "a &lt; b".
    /// </remarks>
    public static string ReadLogText(string json)
    {
        if (!TryParse(json, out var root)
            || root.ValueKind != JsonValueKind.Object
            || ReadString(root, "text") is not { } html)
        {
            return string.Empty;
        }
        return WebUtility.HtmlDecode(Markup().Replace(html, string.Empty));
    }

    [GeneratedRegex("<[^>]*>")]
    private static partial Regex Markup();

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
        var startedAt = ReadStartTime(element);
        var durationMs = ReadLong(element, "durationMillis");

        // Jenkins' OWN clock at the moment it answered: when the run started, plus how long it says
        // it has been going. Used instead of this server's clock so that a difference between the
        // two - which there always is - cannot turn into a wrong elapsed time on a running stage.
        var now = startedAt is { } start ? start.ToUnixTimeMilliseconds() + durationMs : (long?)null;

        return new PipelineRunDto
        {
            Number = number,
            Status = status,
            StartedAt = startedAt,
            DurationMs = durationMs,
            IsLive = status.IsLive(),
            Url = jobUrl is null ? null : $"{jobUrl.TrimEnd('/')}/{number}/",
            Stages = ReadStages(element, status.IsLive(), now),
        };
    }

    /// <param name="runIsLive">Whether the run can still change, which decides how an unfinished
    /// stage is reported.</param>
    /// <param name="now">Jenkins' clock when it answered, in epoch milliseconds; null when the run
    /// carried no start time.</param>
    private static IReadOnlyList<PipelineRunStageDto> ReadStages(
        JsonElement run, bool runIsLive, long? now)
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
            var duration = ReadLong(stage, "durationMillis");

            // A stage that has NOT FINISHED is reported by wfapi with a negative duration - and,
            // far more misleadingly, with status SUCCESS. Captured from a real in-flight build:
            //
            //   {"name":"Test","status":"SUCCESS","durationMillis":-28,"pauseDurationMillis":-28}
            //
            // while the run itself was still IN_PROGRESS. Taken at face value, every branch of a
            // parallel group turns green the moment the FIRST one finishes, and only corrects
            // itself when the branch genuinely ends.
            //
            // The negative duration is the reliable signal, not the status: a finished stage never
            // has one, so this cannot misfire on a stage that really did succeed. The status is
            // only overridden while the run can still change; on a finished run a negative duration
            // is nonsense from a clock, and the reported status is still the best answer available.
            if (duration < 0)
            {
                // Elapsed time is only derivable while the run is live, where "now" is a real
                // moment. On a finished run, measuring to the run's END would claim the stage ran
                // until then, which it may not have - so the number is dropped rather than invented.
                duration = runIsLive ? ElapsedSince(stage, now) : 0;
                if (runIsLive)
                {
                    status = RunStatus.Running;
                }
            }

            result.Add(new PipelineRunStageDto
            {
                Id = id!,
                Name = name!,
                Status = status,
                DurationMs = duration,
                // A stage that never executed has nothing to show, so the UI should not offer
                // a click that comes back empty.
                HasLog = status is not (RunStatus.Skipped or RunStatus.Pending),
            });
        }
        return result;
    }

    /// <summary>
    /// How long a still-running stage has been going, from Jenkins' clock rather than ours.
    /// </summary>
    /// <remarks>
    /// Zero when it cannot be worked out, which is the honest answer: the UI hides a zero duration
    /// rather than showing a number it made up. Never negative.
    /// </remarks>
    private static long ElapsedSince(JsonElement stage, long? now)
    {
        if (now is not { } clock)
        {
            return 0;
        }
        var started = ReadLong(stage, "startTimeMillis");
        return started > 0 && clock > started ? clock - started : 0;
    }

    /// <summary>
    /// Jenkins sends epoch milliseconds as <c>startTimeMillis</c>.
    /// </summary>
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

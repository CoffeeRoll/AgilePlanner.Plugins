using AgilePlanner.Plugins.Jenkins.Pipelines;
using System.Text.Json;
using Xunit;

namespace AgilePlanner.Plugins.Tests;

/// <summary>
/// How <see cref="RunStatus"/> appears ON THE WIRE.
/// </summary>
/// <remarks>
/// The frontend declares this as a string union - `"Pending" | "Running" | "Succeeded" | ...` in
/// web/src/endpoints.ts - and every rendering decision is an equality test against one of those
/// words: the glyph, the chip colour, the failed border, the running spinner.
///
/// System.Text.Json serializes an enum as its NUMBER unless told otherwise, and nothing in the host
/// registers a JsonStringEnumConverter (there is no AddJsonOptions call in the API at all). So
/// unless the enum itself says to serialize as a string, the TypeScript contract does not hold:
/// statuses arrive as 0-8, match none of the comparisons, and every stage renders as an
/// anonymous grey circle no matter what it has done. TypeScript cannot catch it - it describes a
/// payload it never validates.
///
/// These use JsonSerializerDefaults.Web, which is what ASP.NET Core MVC uses, so this is the real
/// serializer and not an approximation of it.
/// </remarks>
public class RunStatusWireFormatTests
{
    private static readonly JsonSerializerOptions AsMvcDoes = new(JsonSerializerDefaults.Web);

    [Fact]
    public void ARunsStatusIsAWordNotANumber()
    {
        var json = JsonSerializer.Serialize(
            new PipelineRunDto { Number = 42, Status = RunStatus.Succeeded }, AsMvcDoes);

        Assert.Contains("\"status\":\"Succeeded\"", json);
    }

    [Fact]
    public void AStagesStatusIsAWordNotANumber()
    {
        var json = JsonSerializer.Serialize(
            new PipelineRunStageDto { Id = "7", Name = "Build", Status = RunStatus.Failed }, AsMvcDoes);

        Assert.Contains("\"status\":\"Failed\"", json);
    }

    /// <summary>
    /// Every member, because the UI has a branch per state and a value that serializes as a number
    /// is invisible there rather than wrong in an obvious way.
    /// </summary>
    [Theory]
    [InlineData(RunStatus.Pending, "Pending")]
    [InlineData(RunStatus.Running, "Running")]
    [InlineData(RunStatus.Succeeded, "Succeeded")]
    [InlineData(RunStatus.Failed, "Failed")]
    [InlineData(RunStatus.Unstable, "Unstable")]
    [InlineData(RunStatus.Aborted, "Aborted")]
    [InlineData(RunStatus.Skipped, "Skipped")]
    [InlineData(RunStatus.AwaitingInput, "AwaitingInput")]
    [InlineData(RunStatus.Unknown, "Unknown")]
    public void EveryStatusSerializesAsTheNameTheFrontendMatchesOn(RunStatus status, string expected)
    {
        Assert.Equal($"\"{expected}\"", JsonSerializer.Serialize(status, AsMvcDoes));
    }
}

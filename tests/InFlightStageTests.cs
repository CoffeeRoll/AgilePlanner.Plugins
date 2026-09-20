using AgilePlanner.Plugins.Jenkins.Pipelines;
using System.Linq;
using Xunit;

namespace AgilePlanner.Plugins.Tests;

/// <summary>
/// What <c>wfapi</c> reports while a parallel group is still running.
/// </summary>
/// <remarks>
/// CAPTURED FROM A REAL BUILD, not constructed. Specs/PipelineEditor.md asked for exactly this
/// artifact from the start, because the question it answers - what the run data says about branches
/// - could not be settled any other way.
///
/// The payload below is build #18 of a two-branch pipeline, taken while it was IN_PROGRESS. The
/// quirk it records: an unfinished stage is reported with status SUCCESS and a NEGATIVE duration.
/// Read literally, every branch of a group turned green the moment the first one finished.
/// </remarks>
public class InFlightStageTests
{
    /// <summary>
    /// Build #18, mid-flight, trimmed to the fields the reader uses.
    /// </summary>
    private const string RunInProgress = """
    {
      "id": "18",
      "name": "#18",
      "status": "IN_PROGRESS",
      "startTimeMillis": 1786909455046,
      "endTimeMillis": 1786909459653,
      "durationMillis": 4607,
      "stages": [
        { "id": "6",  "name": "Checkout",     "status": "SUCCESS", "startTimeMillis": 1786909455320, "durationMillis": 337 },
        { "id": "11", "name": "Build & Test", "status": "SUCCESS", "startTimeMillis": 1786909455687, "durationMillis": 116 },
        { "id": "17", "name": "Build",        "status": "SUCCESS", "startTimeMillis": 1786909455775, "durationMillis": 150 },
        { "id": "19", "name": "Test",         "status": "SUCCESS", "startTimeMillis": 1786909455803, "durationMillis": -28, "pauseDurationMillis": -28 }
      ]
    }
    """;

    private static PipelineRunStageDto Stage(PipelineRunDto run, string name) =>
        run.Stages.Single(s => s.Name == name);

    [Fact]
    public void AStageStillRunningIsNotReportedAsSucceeded()
    {
        var run = WorkflowApiReader.ReadRun(RunInProgress)!;

        // Jenkins says SUCCESS for this one. It is still going, and the negative duration is what
        // gives it away.
        Assert.Equal(RunStatus.Running, Stage(run, "Test").Status);
    }

    [Fact]
    public void StagesThatGenuinelyFinishedKeepTheirStatus()
    {
        var run = WorkflowApiReader.ReadRun(RunInProgress)!;

        // The whole point: branches update INDEPENDENTLY. One finished, one running.
        Assert.Equal(RunStatus.Succeeded, Stage(run, "Build").Status);
        Assert.Equal(RunStatus.Succeeded, Stage(run, "Checkout").Status);
        Assert.Equal(150, Stage(run, "Build").DurationMs);
    }

    [Fact]
    public void ARunningStageShowsHowLongItHasBeenGoing()
    {
        var run = WorkflowApiReader.ReadRun(RunInProgress)!;

        // Jenkins' own clock: the run started at 1786909455046 and has been going 4607ms, so "now"
        // is 1786909459653. The stage started at 1786909455803. Computed from the payload rather
        // than from this machine's clock, which would drift against Jenkins.
        Assert.Equal(1786909459653 - 1786909455803, Stage(run, "Test").DurationMs);
    }

    [Fact]
    public void ANegativeDurationNeverReachesTheUi()
    {
        var run = WorkflowApiReader.ReadRun(RunInProgress)!;

        Assert.All(run.Stages, s => Assert.True(s.DurationMs >= 0, $"{s.Name} had {s.DurationMs}ms"));
    }

    [Fact]
    public void AFinishedRunKeepsWhatJenkinsSaidEvenIfADurationIsOdd()
    {
        // On a run that cannot change any more, a negative duration is nonsense from a clock rather
        // than evidence of progress - so the reported status stands and only the number is cleaned.
        var finished = RunInProgress.Replace("\"status\": \"IN_PROGRESS\"", "\"status\": \"SUCCESS\"");

        var run = WorkflowApiReader.ReadRun(finished)!;

        Assert.Equal(RunStatus.Succeeded, Stage(run, "Test").Status);
        Assert.Equal(0, Stage(run, "Test").DurationMs);
    }
}

using AgilePlanner.Plugins.Jenkins.Pipelines;
using System.Linq;
using Xunit;

namespace AgilePlanner.Plugins.Tests;

/// <summary>
/// Reading Jenkins Workflow API payloads.
/// </summary>
/// <remarks>
/// Captured payload shapes rather than a live Jenkins, so the parsing is pinned without a
/// container. The cases that matter are the malformed ones: this reads a third-party server's JSON
/// over a network, and the page it feeds exists to keep working when that server does not.
/// </remarks>
public class WorkflowApiReaderTests
{
    /// <summary>
    /// A describe payload shaped the way pipeline-stage-view emits it, mid-run.
    /// </summary>
    private const string RunInProgress = """
    {
      "id": "42",
      "name": "#42",
      "status": "IN_PROGRESS",
      "startTimeMillis": 1754870000000,
      "durationMillis": 15000,
      "stages": [
        { "id": "6",  "name": "Build", "status": "SUCCESS",     "durationMillis": 9000 },
        { "id": "17", "name": "Test",  "status": "IN_PROGRESS", "durationMillis": 6000 },
        { "id": "24", "name": "Deploy","status": "NOT_EXECUTED","durationMillis": 0 }
      ]
    }
    """;

    [Fact]
    public void ReadsARunAndItsStages()
    {
        var run = WorkflowApiReader.ReadRun(RunInProgress, "https://ci.example/job/pl-7");

        Assert.NotNull(run);
        Assert.Equal(42, run!.Number);
        Assert.Equal(RunStatus.Running, run.Status);
        Assert.Equal(15000, run.DurationMs);
        Assert.Equal(["Build", "Test", "Deploy"], run.Stages.Select(s => s.Name));
        Assert.Equal(
            [RunStatus.Succeeded, RunStatus.Running, RunStatus.Skipped],
            run.Stages.Select(s => s.Status));
    }

    [Fact]
    public void ARunningRunIsMarkedLiveSoTheUiKeepsPolling()
    {
        var run = WorkflowApiReader.ReadRun(RunInProgress);

        // Derived here rather than in the frontend, so "which statuses are still moving" is
        // decided once, next to the map that defines them.
        Assert.True(run!.IsLive);
    }

    [Fact]
    public void BuildsTheBrowserUrlFromTheJobUrl()
    {
        var run = WorkflowApiReader.ReadRun(RunInProgress, "https://ci.example/job/pl-7/");

        // Trailing slash on the job url must not produce a doubled one, since this ends up in
        // an href.
        Assert.Equal("https://ci.example/job/pl-7/42/", run!.Url);
    }

    [Fact]
    public void StagesThatNeverRanOfferNoLog()
    {
        var run = WorkflowApiReader.ReadRun(RunInProgress);

        var deploy = run!.Stages.Single(s => s.Name == "Deploy");
        // Offering a log link that comes back empty is worse than not offering one.
        Assert.False(deploy.HasLog);
        Assert.True(run.Stages.Single(s => s.Name == "Build").HasLog);
    }

    [Fact]
    public void ReadsTheBuildNumberEvenThoughJenkinsSendsItAsAString()
    {
        // The specific reason the reader does not just call GetInt32.
        var run = WorkflowApiReader.ReadRun("""{ "id": "108", "status": "SUCCESS" }""");

        Assert.Equal(108, run!.Number);
    }

    [Fact]
    public void ReadsAListOfRuns()
    {
        var runs = WorkflowApiReader.ReadRuns("""
        [
          { "id": "42", "status": "IN_PROGRESS" },
          { "id": "41", "status": "SUCCESS" },
          { "id": "40", "status": "FAILED" }
        ]
        """);

        Assert.Equal([42, 41, 40], runs.Select(r => r.Number));
        Assert.Equal(RunStatus.Failed, runs[2].Status);
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("<html>502 Bad Gateway</html>")]
    [InlineData("{ not json at all")]
    public void MalformedPayloadsYieldNothingRatherThanThrowing(string payload)
    {
        // An HTML error page is the normal failure here, not an exceptional one: it is what a
        // proxy or a login page in front of Jenkins returns.
        Assert.Null(WorkflowApiReader.ReadRun(payload));
        Assert.Empty(WorkflowApiReader.ReadRuns(payload));
    }

    [Fact]
    public void ARunWithNoStagesStillReads()
    {
        // A queued build that has not started executing has no stages yet, and must still render.
        var run = WorkflowApiReader.ReadRun("""{ "id": "43", "status": "QUEUED" }""");

        Assert.NotNull(run);
        Assert.Empty(run!.Stages);
        Assert.Equal(RunStatus.Pending, run.Status);
    }

    [Fact]
    public void StagesMissingAnIdOrNameAreDropped()
    {
        var run = WorkflowApiReader.ReadRun("""
        {
          "id": "44", "status": "SUCCESS",
          "stages": [
            { "id": "1", "name": "Good", "status": "SUCCESS" },
            { "name": "No id", "status": "SUCCESS" },
            { "id": "3", "status": "SUCCESS" }
          ]
        }
        """);

        // Dropped rather than defaulted: a stage with an invented id produces a log link that
        // fetches some other stage's output, which is worse than the stage not appearing.
        Assert.Equal(["Good"], run!.Stages.Select(s => s.Name));
    }

    [Fact]
    public void AnUnrecognisedStatusDoesNotSinkTheWholeRun()
    {
        var run = WorkflowApiReader.ReadRun("""
        { "id": "45", "status": "SOMETHING_NEW",
          "stages": [ { "id": "1", "name": "Build", "status": "ALSO_NEW" } ] }
        """);

        Assert.Equal(RunStatus.Unknown, run!.Status);
        Assert.Equal(RunStatus.Unknown, run.Stages.Single().Status);
        // Unknown is settled, so an unreadable status cannot leave the page polling forever.
        Assert.False(run.IsLive);
    }

    /// <summary>
    /// A stage's describe payload, as Jenkins returned it for a stage of one echo step. The
    /// output is in the step's log; the stage's own log is empty.
    /// </summary>
    [Fact]
    public void AStagesOutputIsReadFromItsSteps()
    {
        var steps = WorkflowApiReader.ReadStepIds("""
        {
          "id": "6", "name": "Build", "status": "SUCCESS",
          "stageFlowNodes": [
            { "id": "7", "name": "Print Message", "status": "SUCCESS",
              "parameterDescription": "built", "parentNodes": ["6"] },
            { "id": "9", "name": "Shell Script", "status": "SUCCESS", "parentNodes": ["6"] }
          ]
        }
        """);

        Assert.Equal(["7", "9"], steps);
    }

    [Fact]
    public void OnlyNumericStepIdsReachAUrl()
    {
        var steps = WorkflowApiReader.ReadStepIds("""
        { "stageFlowNodes": [ { "id": "7" }, { "id": "../../script" }, { "id": "" }, { "name": "no id" }, 8 ] }
        """);

        Assert.Equal(["7"], steps);
        Assert.Empty(WorkflowApiReader.ReadStepIds("{ \"id\": \"6\" }"));
        Assert.Empty(WorkflowApiReader.ReadStepIds("not json"));
    }

    /// <summary>
    /// A step's log payload, as Jenkins returned it for <c>echo 'built &lt;b&gt; &amp; c'</c>: the
    /// text is HTML.
    /// </summary>
    [Fact]
    public void AStepsLogIsPlainTextAsPrinted()
    {
        var text = WorkflowApiReader.ReadLogText("""
        { "nodeId": "7", "nodeStatus": "SUCCESS", "length": 23, "hasMore": false,
          "text": "built &lt;b&gt; &amp; c\nsee <a href='https://ci.example/x'>https://ci.example/x</a>\n",
          "consoleUrl": "/job/x/1/execution/node/7/log" }
        """);

        Assert.Equal("built <b> & c\nsee https://ci.example/x\n", text);
    }

    [Fact]
    public void AnEmptyOrUnreadableLogIsEmpty()
    {
        // What the stage node itself answers.
        Assert.Equal("", WorkflowApiReader.ReadLogText("""
        { "nodeId": "6", "nodeStatus": "SUCCESS", "length": 0, "hasMore": false, "consoleUrl": null }
        """));
        Assert.Equal("", WorkflowApiReader.ReadLogText("<html>Found</html>"));
    }
}

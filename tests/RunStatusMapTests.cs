using AgilePlanner.Plugins.Jenkins.Pipelines;
using Xunit;

namespace AgilePlanner.Plugins.Tests;

/// <summary>
/// Jenkins' Workflow API vocabulary, translated into ours.
/// </summary>
/// <remarks>
/// Worth table-driving because the interesting values are the ones nobody thinks of. SUCCESS and
/// FAILED are obvious and will be right; NOT_EXECUTED and PAUSED_PENDING_INPUT decide whether a
/// skipped stage looks stuck forever and whether a run waiting on a human is mistaken for a dead
/// one.
///
/// The totality case matters most. Jenkins may add a status in a version nobody here has run, and
/// this map is on the path of every stage that renders.
/// </remarks>
public class RunStatusMapTests
{
    [Theory]
    [InlineData("SUCCESS", RunStatus.Succeeded)]
    [InlineData("FAILED", RunStatus.Failed)]
    [InlineData("FAILURE", RunStatus.Failed)]
    [InlineData("IN_PROGRESS", RunStatus.Running)]
    [InlineData("ABORTED", RunStatus.Aborted)]
    [InlineData("UNSTABLE", RunStatus.Unstable)]
    // A stage an earlier failure meant we never reached. Not pending: it is never going to run.
    [InlineData("NOT_EXECUTED", RunStatus.Skipped)]
    // Waiting on a person to approve an input step, not broken.
    [InlineData("PAUSED_PENDING_INPUT", RunStatus.AwaitingInput)]
    [InlineData("QUEUED", RunStatus.Pending)]
    public void MapsTheStatusesJenkinsActuallySends(string wfapi, RunStatus expected)
        => Assert.Equal(expected, RunStatusMap.FromWorkflowApi(wfapi));

    [Theory]
    [InlineData("success")]
    [InlineData("  SUCCESS  ")]
    public void IsForgivingAboutCaseAndWhitespace(string wfapi)
        => Assert.Equal(RunStatus.Succeeded, RunStatusMap.FromWorkflowApi(wfapi));

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("SOMETHING_JENKINS_ADDED_LATER")]
    public void AnythingUnrecognisedBecomesUnknownRatherThanThrowing(string? wfapi)
    {
        // The whole point of the map being total. This sits on the path of every stage that
        // renders, so a status from a newer Jenkins must degrade to a label, not an exception.
        Assert.Equal(RunStatus.Unknown, RunStatusMap.FromWorkflowApi(wfapi));
    }

    [Theory]
    [InlineData(RunStatus.Running)]
    [InlineData(RunStatus.Pending)]
    // Waiting on a human still changes, so the UI must keep watching it.
    [InlineData(RunStatus.AwaitingInput)]
    public void LiveStatesKeepThePagePolling(RunStatus status) => Assert.True(status.IsLive());

    [Theory]
    [InlineData(RunStatus.Succeeded)]
    [InlineData(RunStatus.Failed)]
    [InlineData(RunStatus.Aborted)]
    [InlineData(RunStatus.Unstable)]
    [InlineData(RunStatus.Skipped)]
    // Unknown is treated as settled on purpose: polling forever on a status we cannot interpret
    // is how one unrecognised value turns every open tab into a request generator.
    [InlineData(RunStatus.Unknown)]
    public void SettledStatesStopThePolling(RunStatus status) => Assert.False(status.IsLive());

    [Theory]
    [InlineData(RunStatus.Failed, true)]
    [InlineData(RunStatus.Aborted, true)]
    [InlineData(RunStatus.Unstable, false)]
    [InlineData(RunStatus.Succeeded, false)]
    public void OnlyAStopTheRunOutcomeCountsAsTerminalFailure(RunStatus status, bool expected)
    {
        // Unstable is the trap: the build went on to finish, so the stages after it did run, and
        // rendering them as skipped would be a lie.
        Assert.Equal(expected, status.IsTerminalFailure());
    }
}

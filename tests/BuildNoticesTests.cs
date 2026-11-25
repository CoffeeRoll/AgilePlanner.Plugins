using AgilePlanner.Plugins.Jenkins.Pipelines;
using Microsoft.AspNetCore.DataProtection;
using System.Linq;
using System.Xml.Linq;
using Xunit;

namespace AgilePlanner.Plugins.Tests;

/// <summary>
/// The address Jenkins reports builds to. Its token is the only check on an anonymous endpoint, so
/// it has to name the project it was made for and nothing else; and the job property that carries
/// it must not change on every run, or every run rewrites the job's configuration.
/// </summary>
public class BuildNoticesTests
{
    private const string Callback = "http://apiservice:8080";

    private readonly BuildNotices _notices = new(new EphemeralDataProtectionProvider());

    [Fact]
    public void A_callback_address_names_the_project_it_was_made_for()
    {
        var url = _notices.CallbackUrl(Callback, 42);

        Assert.StartsWith(Callback + BuildNotices.CallbackPath, url);
        Assert.Equal(42, _notices.ProjectFor(url[(Callback + BuildNotices.CallbackPath).Length..]));
    }

    [Theory]
    [InlineData("42")]
    [InlineData("not-a-token")]
    [InlineData("")]
    public void A_token_this_deployment_did_not_sign_names_no_project(string token)
    {
        Assert.Null(_notices.ProjectFor(token));
    }

    [Fact]
    public void A_token_signed_by_another_deployment_names_no_project()
    {
        var elsewhere = new BuildNotices(new EphemeralDataProtectionProvider());
        var url = elsewhere.CallbackUrl(Callback, 42);

        Assert.Null(_notices.ProjectFor(url[(Callback + BuildNotices.CallbackPath).Length..]));
    }

    [Fact]
    public void A_job_gets_the_notification_property_once_and_keeps_it()
    {
        var config = Job();

        Assert.True(_notices.Apply(config, Callback, 42));
        Assert.False(_notices.Apply(config, Callback, 42));

        var endpoint = Assert.Single(config.Descendants("com.tikal.hudson.plugins.notification.Endpoint"));
        Assert.Equal("JSON", endpoint.Element("format")?.Value);
        Assert.Equal("all", endpoint.Element("event")?.Value);
        Assert.StartsWith(Callback + BuildNotices.CallbackPath, endpoint.Descendants("urlOrId").Single().Value);
    }

    [Fact]
    public void A_job_reporting_to_another_project_or_address_is_pointed_back_here()
    {
        var config = Job();
        _notices.Apply(config, Callback, 7);

        Assert.True(_notices.Apply(config, Callback, 42));
        Assert.True(_notices.Apply(config, "http://moved:8080", 42));

        var url = Assert.Single(config.Descendants("urlOrId")).Value;
        Assert.Equal(42, _notices.ProjectFor(url[("http://moved:8080" + BuildNotices.CallbackPath).Length..]));
    }

    [Fact]
    public void The_rest_of_the_jobs_configuration_is_left_as_it_was()
    {
        var config = Job();
        var definition = config.Root!.Element("definition")!.ToString();

        _notices.Apply(config, Callback, 42);

        Assert.Equal(definition, config.Root.Element("definition")!.ToString());
        Assert.Single(config.Root.Elements("properties"));
    }

    private static XDocument Job() => XDocument.Parse(
        "<flow-definition plugin=\"workflow-job\"><description/><properties/>" +
        "<definition class=\"org.jenkinsci.plugins.workflow.cps.CpsFlowDefinition\"><script>pipeline {}</script></definition>" +
        "</flow-definition>");
}

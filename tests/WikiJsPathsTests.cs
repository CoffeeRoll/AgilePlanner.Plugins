using AgilePlanner.Plugins.WikiJs;
using Xunit;

namespace AgilePlanner.Plugins.Tests;

/// <summary>
/// Where "Edit on Wiki.js" puts a requirement's page, and why the first segment matters.
/// </summary>
/// <remarks>
/// Wiki.js 2 shows a page at a reserved path but will not edit it, so a wrong first segment is
/// invisible until somebody clicks the button: the page is created, linked and viewable, and its
/// editor answers with an error. That is how AP-28 looked.
/// </remarks>
public class WikiJsPathsTests
{
    [Fact]
    public void A_two_letter_project_key_gets_a_prefix_so_the_page_can_be_edited()
    {
        // AP-28: "ap/requirements/req-1" was created and viewable, and its editor refused it.
        Assert.Equal("project-ap/requirements/req-1", WikiJsPaths.RequirementPage(1, "AP", "REQ-1"));
    }

    [Theory]
    [InlineData("AGP", "agp/requirements/req-7")]
    [InlineData("PLAN", "plan/requirements/req-7")]
    [InlineData("TP2", "tp2/requirements/req-7")]
    public void Any_other_key_keeps_the_path_it_always_had(string key, string expected)
    {
        // Existing pages stay where they are: moving them would leave their links pointing at nothing.
        Assert.Equal(expected, WikiJsPaths.RequirementPage(1, key, "REQ-7"));
    }

    [Fact]
    public void A_project_without_a_key_is_filed_under_its_id()
    {
        Assert.Equal("project-5/requirements/req-2", WikiJsPaths.RequirementPage(5, null, "REQ-2"));
        Assert.Equal("project-5/requirements/req-2", WikiJsPaths.RequirementPage(5, "  ", "REQ-2"));
    }

    /// <summary>
    /// Wiki.js 2's own rule, checked against the running wiki: each of these first segments made
    /// its editor answer "starts with a system reserved path", and the rest opened it.
    /// </summary>
    [Theory]
    [InlineData("a", true)]
    [InlineData("ap", true)]
    [InlineData("xy", true)]
    [InlineData("pt-br", true)]
    [InlineData("img", true)]
    [InlineData("login", true)]
    [InlineData("abc", false)]
    [InlineData("agp", false)]
    [InlineData("project-ap", false)]
    [InlineData("home", false)]
    public void Matches_what_wikijs_reserves(string section, bool reserved)
    {
        Assert.Equal(reserved, WikiJsPaths.IsReserved(section));
    }
}

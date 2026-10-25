using System.Collections.Generic;
using System.Text.RegularExpressions;

namespace AgilePlanner.Plugins.WikiJs;

/// <summary>
/// Where a requirement's wiki page lives: <c>{project}/requirements/req-{n}</c>.
/// </summary>
/// <remarks>
/// <para>
/// The first segment has to be one Wiki.js will open in its editor. Wiki.js 2 refuses to edit, or
/// to create through its own UI, a page whose path starts with a reserved section: one letter, two
/// letters (which it reads as a language code), or a word it routes itself, such as <c>img</c>.
/// A page created at such a path through GraphQL, as this plugin creates them, exists and can be
/// viewed, but its edit URL answers "Cannot create this page because it starts with a system
/// reserved path". A two-letter project key such as AP did exactly that (AP-28).
/// </para>
/// <para>
/// Such a key gets a <c>project-</c> prefix. Every other key keeps the path it always had, so
/// pages that can already be edited stay where they are.
/// </para>
/// </remarks>
public static partial class WikiJsPaths
{
    /// <summary>
    /// Wiki.js 2's own list: <c>reservedPaths</c> in <c>server/app/data.yml</c>.
    /// </summary>
    private static readonly HashSet<string> ReservedWords =
        ["login", "logout", "register", "verify", "favicons", "fonts", "img", "js", "svg"];

    public static string RequirementPage(long projectId, string? projectKey, string requirementRef)
    {
        var root = (string.IsNullOrWhiteSpace(projectKey) ? $"project-{projectId}" : projectKey).ToLowerInvariant();
        if (IsReserved(root))
        {
            root = $"project-{root}";
        }
        return $"{root}/requirements/{requirementRef.ToLowerInvariant()}";
    }

    /// <summary>
    /// Wiki.js 2's <c>isReservedPath</c> for one section (<c>server/helpers/page.js</c>).
    /// </summary>
    public static bool IsReserved(string section) =>
        section.Length <= 1 || LanguageCode().IsMatch(section) || ReservedWords.Contains(section);

    /// <summary>
    /// Wiki.js 2's <c>localeSegmentRegex</c>: "en", "pt-br".
    /// </summary>
    [GeneratedRegex("^[A-Z]{2}(-[A-Z]{2})?$", RegexOptions.IgnoreCase)]
    private static partial Regex LanguageCode();
}

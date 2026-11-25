using System;
using System.Globalization;
using System.Linq;
using System.Security.Cryptography;
using System.Xml.Linq;
using Microsoft.AspNetCore.DataProtection;

namespace AgilePlanner.Plugins.Jenkins.Pipelines;

/// <summary>
/// Jenkins telling AgilePlanner when a build starts and finishes, so the pipelines pages can stop
/// polling for it (AgilePlanner Specs/SSE.md, "Pipelines").
/// </summary>
/// <remarks>
/// <para>
/// Jenkins' Notification plugin posts to an address set on each job, as a property in the job's
/// <c>config.xml</c>. AgilePlanner already rewrites that file for the jobs it manages before every
/// run, so it adds the property in the same write and no job is configured by hand.
/// </para>
/// <para>
/// The address carries a token that names the project, signed with the API's own data-protection
/// keys. Jenkins presents no other credential, and none is needed: a valid token lets the caller
/// make the project's pipelines pages reload, which reveals nothing, since every reload reads
/// Jenkins again with the reader's own token. The keys rotate on their own schedule, and a token
/// signed with a retired key stops validating, at which point the next run writes a fresh one.
/// </para>
/// </remarks>
public sealed class BuildNotices(IDataProtectionProvider _protection)
{
    /// <summary>
    /// The path Jenkins posts to, after the configured callback address.
    /// </summary>
    public const string CallbackPath = "/api/v1/pipelines/build-notices/";

    private const string PropertyName = "com.tikal.hudson.plugins.notification.HudsonNotificationProperty";
    private const string EndpointName = "com.tikal.hudson.plugins.notification.Endpoint";

    private IDataProtector Protector => _protection.CreateProtector("AgilePlanner.Plugins.Jenkins.BuildNotices");

    /// <summary>
    /// The address Jenkins should post a project's build events to.
    /// </summary>
    public string CallbackUrl(string callbackBase, long projectId) =>
        callbackBase.TrimEnd('/') + CallbackPath + Protector.Protect(projectId.ToString(CultureInfo.InvariantCulture));

    /// <summary>
    /// The project a token names, or null when it is not one this deployment signed.
    /// </summary>
    public long? ProjectFor(string token)
    {
        try
        {
            return long.TryParse(Protector.Unprotect(token), NumberStyles.Integer, CultureInfo.InvariantCulture, out var id) ? id : null;
        }
        catch (CryptographicException)
        {
            return null;
        }
        catch (FormatException)
        {
            return null;
        }
    }

    /// <summary>
    /// Makes the job's notification endpoint post to the project's callback address. Leaves a
    /// job alone that already posts to a valid address for the same project, so a job's
    /// configuration is not rewritten on every run (a fresh token differs every time it is made).
    /// Returns whether the document changed.
    /// </summary>
    public bool Apply(XDocument config, string callbackBase, long projectId)
    {
        var properties = config.Root!.Element("properties");
        if (properties is null)
        {
            properties = new XElement("properties");
            config.Root.Add(properties);
        }

        var existing = properties.Element(PropertyName);
        if (existing is not null && PostsTo(existing, callbackBase, projectId))
        {
            return false;
        }
        existing?.Remove();
        properties.Add(Property(CallbackUrl(callbackBase, projectId)));
        return true;
    }

    /// <summary>
    /// The Notification plugin's job property: one JSON endpoint over HTTP, told of every phase
    /// of every build (started, completed, finalized), with no log lines.
    /// </summary>
    internal static XElement Property(string url) =>
        new(PropertyName,
            new XAttribute("plugin", "notification"),
            new XElement("endpoints",
                new XElement(EndpointName,
                    new XElement("protocol", "HTTP"),
                    new XElement("format", "JSON"),
                    new XElement("urlInfo",
                        new XElement("urlOrId", url),
                        new XElement("urlType", "PUBLIC")),
                    new XElement("event", "all"),
                    new XElement("timeout", 30000),
                    new XElement("loglines", 0))));

    private bool PostsTo(XElement property, string callbackBase, long projectId)
    {
        var urls = property.Descendants("urlOrId").Select(e => e.Value).ToList();
        var prefix = callbackBase.TrimEnd('/') + CallbackPath;
        return urls.Count == 1 && urls[0].StartsWith(prefix, StringComparison.Ordinal) &&
               ProjectFor(urls[0][prefix.Length..]) == projectId;
    }
}

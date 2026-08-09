using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;

namespace AgilePlanner.Plugins.Mattermost;

/// <summary>A user's handle on the communication service, matched by email.</summary>
public sealed class MemberContact
{
    /// <summary>The email the handle was resolved from (as passed to the lookup).</summary>
    public required string Email { get; init; }

    /// <summary>The user's CURRENT handle on the service (the Mattermost username).</summary>
    public required string Handle { get; init; }

    /// <summary>Browser deep link that opens a conversation with the user, when the provider
    /// can construct one.</summary>
    public string? Url { get; init; }
}

/// <summary>
/// Member-contact lookup — INTERNAL to this plugin (the contacts endpoint and the Mattermost
/// implementation live in the same assembly, so no SDK contract is needed; kept as an interface
/// for testability). Lookups are LIVE and never persisted — a rename on the service shows on the
/// next fetch. Cross-plugin capability sharing is deferred to a proper design session.
/// </summary>
public interface IMemberContactProvider
{
    /// <summary>Stable key, conventionally matching the plugin ("mattermost").</summary>
    string Key { get; }

    /// <summary>Human-readable service name for UI labels ("Mattermost").</summary>
    string DisplayName { get; }

    /// <summary>Resolves emails to current handles. Emails with no account on the service are
    /// simply absent from the result; empty when the service is unreachable or unconfigured —
    /// never throw.</summary>
    Task<IReadOnlyList<MemberContact>> GetContactsAsync(IReadOnlyList<string> emails, CancellationToken ct);
}

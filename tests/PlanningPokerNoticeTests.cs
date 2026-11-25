using AgilePlanner.Plugins.PlanningPoker;
using AgilePlanner.Plugins.PlanningPoker.Data;
using AgilePlanner.PluginSdk;
using Microsoft.Extensions.Logging.Abstractions;
using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Xunit;

namespace AgilePlanner.Plugins.Tests;

/// <summary>
/// The room no longer polls while the project's live stream is open, so a change that sends no
/// notice is a change the other participants do not see. Each change to a room is tried here.
/// </summary>
public class PlanningPokerNoticeTests
{
    private const long ProjectId = 7;
    private static readonly Guid Facilitator = Guid.Parse("00000000-0000-0000-0000-00000000000f");
    private static readonly Guid Voter = Guid.Parse("00000000-0000-0000-0000-0000000000a1");

    private readonly Sessions _sessions = new();
    private readonly Votes _votes = new();
    private readonly Notices _notices = new();

    private PlanningPokerService Service() =>
        // Core data and the user directory are not reached by the changes tried here.
        new(_sessions, _votes, null!, null!, _notices, NullLogger<PlanningPokerService>.Instance);

    private PokerSession Room(long? currentCard = 100) =>
        _sessions.Add(new PokerSession { ProjectId = ProjectId, FacilitatorUserId = Facilitator, CurrentCardId = currentCard, CreatedByName = "facilitator" });

    [Fact]
    public async Task A_vote_tells_the_rooms_project_which_room_changed()
    {
        var room = Room();

        Assert.True(await Service().CastAsync(room.Id, Voter, "5"));

        Assert.Equal([$"{ProjectId}:session:{room.Id}"], _notices.Sent);
    }

    [Fact]
    public async Task Revealing_clearing_and_ending_each_tell_the_room()
    {
        var room = Room();
        var service = Service();

        await service.RevealAsync(room.Id);
        await service.ClearAsync(room.Id);
        await service.EndAsync(room.Id);

        Assert.Equal(Enumerable.Repeat($"{ProjectId}:session:{room.Id}", 3), _notices.Sent);
    }

    [Fact]
    public async Task A_change_that_is_refused_tells_nobody()
    {
        var room = Room(currentCard: null);
        var service = Service();

        Assert.False(await service.CastAsync(room.Id, Voter, "5"));      // no task selected yet
        Assert.False(await service.CastAsync(room.Id, Voter, "banana")); // not in the deck
        Assert.False(await service.RevealAsync(999));                    // no such room

        Assert.Empty(_notices.Sent);
    }

    [Fact]
    public void The_plugin_registers_its_notices_bound_to_its_own_identity()
    {
        var services = new Microsoft.Extensions.DependencyInjection.ServiceCollection();
        // Only the host mints identities (the constructor is internal), so a test reaches for it.
        var identity = typeof(PluginIdentity).GetConstructors(System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)
            .Single().Invoke(["Planning poker", "AgilePlanner.Plugins.PlanningPoker"]);

        new PlanningPokerPlugin().ConfigureServices(new PluginSetupContext(services, new Microsoft.Extensions.Configuration.ConfigurationBuilder().Build(), (PluginIdentity)identity));

        Assert.Contains(services, s => s.ServiceType == typeof(ILiveNotices<PlanningPokerPlugin>));
    }

    private sealed class Notices : ILiveNotices<PlanningPokerPlugin>
    {
        public List<string> Sent { get; } = [];

        public void Changed(long projectId, string topic, string? id = null) => Sent.Add($"{projectId}:{topic}:{id}");
    }

    private sealed class Sessions : IPokerSessionRepository
    {
        private readonly List<PokerSession> _rows = [];

        public PokerSession Add(PokerSession session)
        {
            session.Id = _rows.Count + 1;
            _rows.Add(session);
            return session;
        }

        public Task<PokerSession?> GetByIdAsync(long id) => Task.FromResult(_rows.FirstOrDefault(s => s.Id == id));

        public Task<PokerSession?> GetByProjectAndFacilitatorAsync(long projectId, Guid facilitatorUserId) =>
            Task.FromResult(_rows.FirstOrDefault(s => s.ProjectId == projectId && s.FacilitatorUserId == facilitatorUserId));

        public Task<IReadOnlyList<PokerSession>> GetByProjectAsync(long projectId) =>
            Task.FromResult<IReadOnlyList<PokerSession>>(_rows.Where(s => s.ProjectId == projectId).ToList());

        public Task<PokerSession> AddAsync(PokerSession session) => Task.FromResult(Add(session));

        public Task<PokerSession> UpdateAsync(PokerSession session) => Task.FromResult(session);

        public Task DeleteAsync(PokerSession session)
        {
            _rows.Remove(session);
            return Task.CompletedTask;
        }
    }

    private sealed class Votes : IPokerVoteRepository
    {
        private readonly Dictionary<(long, Guid), string> _votes = [];

        public Task<IReadOnlyList<PokerVote>> GetForSessionAsync(long sessionId) =>
            Task.FromResult<IReadOnlyList<PokerVote>>(_votes.Where(v => v.Key.Item1 == sessionId)
                .Select(v => new PokerVote { PokerSessionId = sessionId, UserId = v.Key.Item2, Value = v.Value }).ToList());

        public Task UpsertAsync(long sessionId, Guid userId, string value)
        {
            _votes[(sessionId, userId)] = value;
            return Task.CompletedTask;
        }

        public Task ClearForSessionAsync(long sessionId)
        {
            foreach (var key in _votes.Keys.Where(k => k.Item1 == sessionId).ToList())
            {
                _votes.Remove(key);
            }
            return Task.CompletedTask;
        }

        public Task<int> CountForSessionAsync(long sessionId) => Task.FromResult(_votes.Keys.Count(k => k.Item1 == sessionId));
    }
}

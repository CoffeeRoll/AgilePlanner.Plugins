using AgilePlanner.Plugins.PlanningPoker.Data;
using Microsoft.EntityFrameworkCore;
using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;

namespace AgilePlanner.Plugins.PlanningPoker;

public interface IPokerSessionRepository
{
    Task<PokerSession?> GetByIdAsync(long id);

    /// <summary>
    /// The caller's own room in a project, if they have one (one room per user).
    /// </summary>
    Task<PokerSession?> GetByProjectAndFacilitatorAsync(long projectId, Guid facilitatorUserId);

    /// <summary>
    /// All rooms of a project, newest first.
    /// </summary>
    Task<IReadOnlyList<PokerSession>> GetByProjectAsync(long projectId);

    Task<PokerSession> AddAsync(PokerSession session);
    Task<PokerSession> UpdateAsync(PokerSession session);

    /// <summary>
    /// Hard-removes the room (its votes are cleared separately first).
    /// </summary>
    Task DeleteAsync(PokerSession session);
}

public interface IPokerVoteRepository
{
    Task<IReadOnlyList<PokerVote>> GetForSessionAsync(long sessionId);
    Task UpsertAsync(long sessionId, Guid userId, string value);
    Task ClearForSessionAsync(long sessionId);
    Task<int> CountForSessionAsync(long sessionId);
}

public class PokerSessionRepository(PokerDbContext context) : IPokerSessionRepository
{
    private readonly PokerDbContext _context = context;
    private readonly DbSet<PokerSession> _dbSet = context.PokerSessions;

    public Task<PokerSession?> GetByIdAsync(long id)
        => _dbSet.FirstOrDefaultAsync(s => s.Id == id && !s.IsDeleted);

    public Task<PokerSession?> GetByProjectAndFacilitatorAsync(long projectId, Guid facilitatorUserId)
        => _dbSet.FirstOrDefaultAsync(s =>
            s.ProjectId == projectId && s.FacilitatorUserId == facilitatorUserId && !s.IsDeleted);

    public async Task<IReadOnlyList<PokerSession>> GetByProjectAsync(long projectId)
    {
        return await _dbSet
            .Where(s => s.ProjectId == projectId && !s.IsDeleted)
            .OrderByDescending(s => s.CreatedAt)
            .ToListAsync();
    }

    public async Task<PokerSession> AddAsync(PokerSession session)
    {
        var added = await _dbSet.AddAsync(session);
        await _context.SaveChangesAsync();
        return added.Entity;
    }

    public async Task<PokerSession> UpdateAsync(PokerSession session)
    {
        _dbSet.Update(session);
        await _context.SaveChangesAsync();
        return session;
    }

    public async Task DeleteAsync(PokerSession session)
    {
        _dbSet.Remove(session);
        await _context.SaveChangesAsync();
    }
}

public class PokerVoteRepository(PokerDbContext context) : IPokerVoteRepository
{
    private readonly PokerDbContext _context = context;
    private readonly DbSet<PokerVote> _dbSet = context.PokerVotes;

    /// <summary>
    /// Ordered by vote time, so the voter list is stable across polls.
    /// </summary>
    public async Task<IReadOnlyList<PokerVote>> GetForSessionAsync(long sessionId)
        => await _dbSet.Where(v => v.PokerSessionId == sessionId).OrderBy(v => v.UpdatedAt).ToListAsync();

    /// <summary>
    /// One vote per user per session - re-voting overwrites in place.
    /// </summary>
    public async Task UpsertAsync(long sessionId, Guid userId, string value)
    {
        var existing = await _dbSet.FirstOrDefaultAsync(v => v.PokerSessionId == sessionId && v.UserId == userId);
        if (existing is null)
        {
            await _dbSet.AddAsync(new PokerVote
            {
                PokerSessionId = sessionId,
                UserId = userId,
                Value = value,
                UpdatedAt = DateTime.UtcNow,
            });
        }
        else
        {
            existing.Value = value;
            existing.UpdatedAt = DateTime.UtcNow;
        }
        await _context.SaveChangesAsync();
    }

    public async Task ClearForSessionAsync(long sessionId)
    {
        var votes = await _dbSet.Where(v => v.PokerSessionId == sessionId).ToListAsync();
        if (votes.Count == 0)
        {
            return;
        }
        _dbSet.RemoveRange(votes);
        await _context.SaveChangesAsync();
    }

    public Task<int> CountForSessionAsync(long sessionId)
        => _dbSet.CountAsync(v => v.PokerSessionId == sessionId);
}

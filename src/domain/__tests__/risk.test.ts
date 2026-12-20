import { describe, expect, it } from 'vitest';
import { evaluateRisk, issueForecast, issuesForRisk } from '../risk';
import { issue, NOW, SETTINGS } from './fixtures';

const run = (needBy: string, issues: ReturnType<typeof issue>[]) =>
  evaluateRisk({ needBy, issues, settings: SETTINGS, now: NOW });

describe('issueForecast', () => {
  it('prefers due date, then sprint end, then release date', () => {
    expect(issueForecast(issue({ dueDate: '2027-02-01', sprintEndDate: '2027-01-15' }))).toBe('2027-02-01');
    expect(issueForecast(issue({ sprintEndDate: '2027-01-15', fixVersionReleaseDate: '2027-03-01' }))).toBe(
      '2027-01-15',
    );
    expect(issueForecast(issue({ fixVersionReleaseDate: '2027-03-01' }))).toBe('2027-03-01');
    expect(issueForecast(issue())).toBeNull();
  });
});

describe('issuesForRisk', () => {
  const epicScope = { type: 'epic' as const, value: 'FUL-1' };

  it('ignores an undated epic once it has children', () => {
    const epic = issue({ key: 'FUL-1', parentKey: null });
    const child = issue({ key: 'FUL-14', dueDate: '2027-01-20' });
    expect(issuesForRisk(epicScope, [epic, child]).map((i) => i.key)).toEqual(['FUL-14']);
  });

  it('keeps a dated epic, and an epic with no children', () => {
    const datedEpic = issue({ key: 'FUL-1', parentKey: null, dueDate: '2027-02-01' });
    const child = issue({ key: 'FUL-14' });
    expect(issuesForRisk(epicScope, [datedEpic, child]).map((i) => i.key)).toEqual(['FUL-14', 'FUL-1']);
    expect(issuesForRisk(epicScope, [issue({ key: 'FUL-1' })]).map((i) => i.key)).toEqual(['FUL-1']);
  });

  it('passes other scopes through', () => {
    const items = [issue(), issue()];
    expect(issuesForRisk({ type: 'jql', value: 'x' }, items)).toBe(items);
  });
});

describe('evaluateRisk', () => {
  it('is on track when every open item is scheduled with enough slack', () => {
    const e = run('2027-01-30', [issue({ dueDate: '2027-01-20' }), issue({ dueDate: '2027-01-10' })]);
    expect(e.status).toBe('onTrack');
    expect(e.forecast).toBe('2027-01-20');
    expect(e.slackDays).toBe(10);
    expect(e.reasons).toEqual([]);
  });

  it('is late when the forecast passes the need-by date (demo: due Feb 10, need Jan 30)', () => {
    const e = run('2027-01-30', [issue({ key: 'FUL-14', dueDate: '2027-02-10' })]);
    expect(e.status).toBe('late');
    expect(e.slackDays).toBe(-11);
    expect(e.reasons).toContain('late');
  });

  it('is at risk when slack is below the threshold', () => {
    const e = run('2027-01-30', [issue({ dueDate: '2027-01-27' })]);
    expect(e.status).toBe('atRisk');
    expect(e.reasons).toEqual(['slackLow']);
  });

  it('flags an empty discovery epic as not scheduled once the need-by date is close', () => {
    const e = run('2027-01-20', []);
    expect(e.daysToNeed).toBe(15);
    expect(e.status).toBe('atRisk');
    expect(e.reasons).toEqual(['notScheduled']);
    expect(e.maturity.total).toBe(0);
  });

  it('is unknown, not at risk, when unscheduled work still has time', () => {
    const e = run('2027-03-30', [issue()]);
    expect(e.status).toBe('unknown');
    expect(e.reasons).toEqual([]);
    expect(e.unscheduledCount).toBe(1);
  });

  it('detects blocked items by flag, blocker link, or status name', () => {
    const e = run('2027-03-30', [
      issue({ key: 'FUL-2', dueDate: '2027-02-01', flagged: true }),
      issue({ key: 'FUL-3', dueDate: '2027-02-01', openBlockerKeys: ['OPS-9'] }),
      issue({ key: 'FUL-4', dueDate: '2027-02-01', statusName: 'Blocked' }),
      issue({ key: 'FUL-5', dueDate: '2027-02-01' }),
    ]);
    expect(e.blockedKeys).toEqual(['FUL-2', 'FUL-3', 'FUL-4']);
    expect(e.status).toBe('atRisk');
  });

  it('detects stale open items', () => {
    const e = run('2027-03-30', [issue({ key: 'FUL-6', dueDate: '2027-02-01', updated: '2026-12-20T00:00:00Z' })]);
    expect(e.staleKeys).toEqual(['FUL-6']);
    expect(e.reasons).toEqual(['stale']);
  });

  it('ignores done items for forecast, staleness and blocking', () => {
    const e = run('2027-01-30', [
      issue({ statusCategory: 'done', dueDate: '2027-03-01', flagged: true, updated: '2026-01-01T00:00:00Z' }),
      issue({ dueDate: '2027-01-15' }),
    ]);
    expect(e.forecast).toBe('2027-01-15');
    expect(e.status).toBe('onTrack');
    expect(e.maturity).toEqual({ total: 2, done: 1, scheduled: 2, estimated: 2 });
  });

  it('is done when every item is done', () => {
    const e = run('2027-01-30', [issue({ statusCategory: 'done' })]);
    expect(e.status).toBe('done');
    expect(e.reasons).toEqual([]);
  });

  it('is late when the need-by date has passed and work is open', () => {
    const e = run('2027-01-01', [issue({ dueDate: '2026-12-31' })]);
    expect(e.status).toBe('late');
  });
});

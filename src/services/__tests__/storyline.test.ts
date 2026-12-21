/**
 * The demo storyline from docs/requirements.md §9, run through the real
 * services against in-memory fakes.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { adfToText } from '../../domain/adf';
import type { UpstreamIssue } from '../../domain/types';
import { findRelated, followWork, getDependents, getRisk, unfollow, UserError } from '../dependencies';
import { evaluateAll, handleIssueEvent } from '../events';
import { applyVerdicts } from '../verdicts';
import { makeServices } from './fakes';

const OWNER = 'acc-pm';
const NEED = 'Final export file format: fields and encoding';

function upstream(overrides: Partial<UpstreamIssue> & { key: string }): UpstreamIssue {
  return {
    summary: overrides.key,
    statusName: 'To Do',
    statusCategory: 'new',
    dueDate: null,
    sprintEndDate: null,
    fixVersionReleaseDate: null,
    hasEstimate: false,
    assigneeAccountId: null,
    flagged: false,
    openBlockerKeys: [],
    updated: '2027-01-05T09:00:00Z',
    parentKey: null,
    ...overrides,
  };
}

describe('demo storyline', () => {
  let t: ReturnType<typeof makeServices>;

  beforeEach(() => {
    t = makeServices();
    t.jira.put(upstream({ key: 'FUL-1', summary: 'Fulcrum discovery' }));
  });

  const follow = () =>
    followWork(t.services, t.jira, {
      ownerAccountId: OWNER,
      downstreamKey: 'nw-88',
      scope: { type: 'epic', value: 'ful-1' },
      needBy: '2027-01-30',
      need: NEED,
      program: 'Northwind',
    });

  it('refuses a follow with no stated need', async () => {
    await expect(
      followWork(t.services, t.jira, {
        ownerAccountId: OWNER,
        downstreamKey: 'NW-88',
        scope: { type: 'issue', value: 'FUL-1' },
        needBy: '2027-01-30',
        need: '   ',
      }),
    ).rejects.toThrow(UserError);
  });

  it('follows a discovery epic with no tickets: unknown, quiet, and marked followed', async () => {
    const dep = await follow();
    expect(dep.downstreamKey).toBe('NW-88');
    expect(dep.evaluation?.status).toBe('unknown');
    expect(t.store.alerts).toEqual([]);
    expect(t.jira.comments).toEqual([]);
    expect([...t.jira.followed]).toEqual(['FUL-1']);
  });

  it('runs the full story: groom, slip, comment, AI verdict, unfollow', async () => {
    const dep = await follow();

    // Fulcrum grooms the epic: a dated child appears and is adopted.
    t.jira.put(upstream({ key: 'FUL-14', parentKey: 'FUL-1', dueDate: '2027-01-20', statusCategory: 'indeterminate' }));
    await handleIssueEvent(t.services, {
      kind: 'created',
      issueKey: 'FUL-14',
      parentKey: 'FUL-1',
      changedFields: [],
      changedText: '',
    });
    let saved = await t.store.getDependency(dep.id);
    expect(saved?.evaluation).toMatchObject({ status: 'onTrack', forecast: '2027-01-20', slackDays: 10 });
    expect(t.jira.followed.has('FUL-14')).toBe(true);
    expect(t.store.alerts).toEqual([]);

    // Fulcrum moves the due date past the need-by date: one slip alert + comment.
    t.jira.put({ ...t.jira.issues.get('FUL-14')!, dueDate: '2027-02-10' });
    const slip = await handleIssueEvent(t.services, {
      kind: 'updated',
      issueKey: 'FUL-14',
      parentKey: 'FUL-1',
      actorAccountId: 'acc-fulcrum-lead',
      changedFields: ['duedate'],
      changedText: '',
    });
    expect(slip).toEqual({ dependencies: 1, alerts: 1 });
    expect(t.store.alerts[0]).toMatchObject({
      type: 'slip',
      upstreamKey: 'FUL-14',
      changedBy: 'acc-fulcrum-lead',
      notified: true,
      summary: 'Forecast moved to 2027-02-10, 11 days after the need-by date (2027-01-30).',
    });
    expect(t.jira.comments).toHaveLength(1);
    expect(t.jira.comments[0]?.issueKey).toBe('NW-88');
    // Minimal by default: no upstream dates in the comment (NFR1).
    expect(adfToText(t.jira.comments[0]?.body)).not.toContain('2027-02-10');

    // The same event again produces nothing new.
    await handleIssueEvent(t.services, {
      kind: 'updated',
      issueKey: 'FUL-14',
      parentKey: 'FUL-1',
      changedFields: ['duedate'],
      changedText: '',
    });
    expect(t.store.alerts).toHaveLength(1);

    // A comment touching the need: keyword fallback, panel only.
    await handleIssueEvent(t.services, {
      kind: 'commented',
      issueKey: 'FUL-14',
      parentKey: 'FUL-1',
      changedFields: [],
      changedText: 'Heads up: switching the export to fixed-width.',
    });
    expect(t.store.alerts[1]).toMatchObject({
      type: 'possibleImpact',
      notified: false,
      quote: 'Heads up: switching the export to fixed-width.',
    });
    // An unrelated comment: nothing.
    await handleIssueEvent(t.services, {
      kind: 'commented',
      issueKey: 'FUL-14',
      parentKey: 'FUL-1',
      changedFields: [],
      changedText: 'Moved standup to 10am.',
    });
    expect(t.store.alerts).toHaveLength(2);

    // The Automation rule's verdict arrives: AI is now connected.
    const result = await applyVerdicts(t.services, {
      issueKey: 'FUL-14',
      verdicts: [
        { downstreamKey: 'NW-88', impact: 'high', reason: 'Export format changes to fixed-width.', quote: 'fixed-width' },
        { downstreamKey: 'NW-999', impact: 'high', reason: 'Hallucinated dependent', quote: '' },
      ],
    });
    expect(result).toEqual({ accepted: 1, ignored: 1 });
    expect(t.store.settings.aiConnectedAt).toBeDefined();
    expect(t.jira.comments).toHaveLength(2);

    // With AI connected, the keyword fallback stops.
    await handleIssueEvent(t.services, {
      kind: 'commented',
      issueKey: 'FUL-14',
      parentKey: 'FUL-1',
      changedFields: [],
      changedText: 'Export encoding will be EBCDIC.',
    });
    expect(t.store.alerts).toHaveLength(3);

    // Upstream view and risk summary.
    expect(await getDependents(t.services, 'FUL-14')).toEqual([
      expect.objectContaining({ downstreamKey: 'NW-88', status: 'late', slackDays: -11, need: NEED }),
    ]);
    expect((await getRisk(t.services, { program: 'Northwind' })).counts).toEqual({ late: 1 });

    // Only the owner can unfollow; unfollowing clears the followed property.
    await expect(unfollow(t.services, dep.id, 'someone-else')).rejects.toBeInstanceOf(UserError);
    await unfollow(t.services, dep.id, OWNER);
    expect(t.jira.followed.size).toBe(0);
    saved = await t.store.getDependency(dep.id);
    expect(saved).toBeUndefined();
  });

  it('still records the alert when posting the comment fails', async () => {
    await follow();
    t.jira.put(upstream({ key: 'FUL-14', parentKey: 'FUL-1', dueDate: '2027-02-10' }));
    t.jira.failComments = true;
    await handleIssueEvent(t.services, {
      kind: 'created',
      issueKey: 'FUL-14',
      parentKey: 'FUL-1',
      changedFields: [],
      changedText: '',
    });
    expect(t.store.alerts[0]).toMatchObject({ type: 'slip', notified: false });
    expect(t.logs.map((l) => l.message)).toContain('Failed to post alert comment');
  });

  it('daily sweep catches time-based risk (not scheduled close to need-by)', async () => {
    const dep = await follow();
    t.clock.advanceHours(24 * 5); // Jan 10: 20 days to need-by, epic still empty
    expect(await evaluateAll(t.services, 60_000)).toEqual({ evaluated: 1, skipped: 0 });
    expect(t.store.alerts).toEqual([expect.objectContaining({ type: 'notScheduled', dependencyId: dep.id })]);
  });

  it('rejects invalid input with a user-facing error', async () => {
    await expect(
      followWork(t.services, t.jira, {
        ownerAccountId: OWNER,
        downstreamKey: 'NW-88',
        scope: { type: 'epic', value: 'FUL-404' },
        needBy: '2027-01-30',
        need: NEED,
      }),
    ).rejects.toThrow("FUL-404 doesn't exist or you can't see it.");
    await expect(
      followWork(t.services, t.jira, {
        ownerAccountId: OWNER,
        downstreamKey: 'NW-88',
        scope: { type: 'issue', value: 'FUL-1' },
        needBy: '30/01/2027',
        need: NEED,
      }),
    ).rejects.toThrow('Need-by must be a date');
  });

  it('suggests related work, excluding what is already followed or dismissed', async () => {
    t.jira.basics.set('NW-88', {
      key: 'NW-88',
      projectKey: 'NW',
      summary: 'Build statement export parser',
      description: 'Parse the Fulcrum export file.',
      labels: [],
      components: [],
      fixVersions: [],
      parentKey: null,
    });
    for (const [key, summary] of [
      ['FUL-14', 'Define export file spec'],
      ['FUL-15', 'Statement export sample files'],
      ['FUL-20', 'Set up CI pipeline'],
    ] as const) {
      t.jira.basics.set(key, { key, projectKey: 'FUL', summary, description: '', labels: [], components: [], fixVersions: [], parentKey: null });
    }
    expect((await findRelated(t.services, t.jira, 'NW-88', ['FUL'])).map((c) => c.key)).toEqual(['FUL-15', 'FUL-14']);
    await t.store.dismiss('NW-88', 'FUL-15');
    expect((await findRelated(t.services, t.jira, 'NW-88', ['FUL'])).map((c) => c.key)).toEqual(['FUL-14']);
  });
});

import { describe, expect, it } from 'vitest';
import { decideAlerts } from '../alerts';
import { evaluation, SETTINGS } from './fixtures';

const DEP = { id: 'dep-1', needBy: '2027-01-30' };

describe('decideAlerts', () => {
  it('stays quiet on the first evaluation', () => {
    expect(decideAlerts(DEP, undefined, evaluation({ status: 'late', reasons: ['late'] }), SETTINGS)).toEqual([]);
  });

  it('alerts once when the forecast slips past the need-by date', () => {
    const prev = evaluation();
    const next = evaluation({ forecast: '2027-02-10', slackDays: -11, status: 'late', reasons: ['late'] });
    const drafts = decideAlerts(DEP, prev, next, SETTINGS, 'FUL-14');
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({ type: 'slip', notify: true, upstreamKey: 'FUL-14' });
    expect(drafts[0]?.summary).toBe('Forecast moved to 2027-02-10, 11 days after the need-by date (2027-01-30).');

    // Same state again: no repeat.
    expect(decideAlerts(DEP, next, next, SETTINGS, 'FUL-14')).toEqual([]);
  });

  it('treats slackLow -> late as the same slip family, but alerts on a material further slip', () => {
    const prev = evaluation({ forecast: '2027-01-27', slackDays: 3, status: 'atRisk', reasons: ['slackLow'] });
    const smallSlip = evaluation({ forecast: '2027-01-31', slackDays: -1, status: 'late', reasons: ['late'] });
    expect(decideAlerts(DEP, prev, smallSlip, SETTINGS)).toEqual([]);

    const bigSlip = evaluation({ forecast: '2027-02-10', slackDays: -11, status: 'late', reasons: ['late'] });
    const drafts = decideAlerts(DEP, smallSlip, bigSlip, SETTINGS);
    expect(drafts.map((d) => d.type)).toEqual(['slip']);
    expect(drafts[0]?.summary).toBe(
      'Slipped further: from 1 day late to 11 days late (forecast 2027-02-10, need-by 2027-01-30).',
    );
  });

  it('alerts on newly blocked items even while already blocked', () => {
    const prev = evaluation({ status: 'atRisk', reasons: ['blocked'], blockedKeys: ['FUL-2'] });
    const next = evaluation({ status: 'atRisk', reasons: ['blocked'], blockedKeys: ['FUL-2', 'FUL-3'] });
    const drafts = decideAlerts(DEP, prev, next, SETTINGS);
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({ type: 'blocked', upstreamKey: 'FUL-3', summary: 'FUL-3 is now blocked.' });
  });

  it('reports an empty scope that is not scheduled', () => {
    const prev = evaluation({ forecast: null, slackDays: null, status: 'unknown', maturity: { total: 0, scheduled: 0, estimated: 0, done: 0 } });
    const next = { ...prev, status: 'atRisk' as const, reasons: ['notScheduled' as const], daysToNeed: 18 };
    const drafts = decideAlerts(DEP, prev, next, SETTINGS);
    expect(drafts[0]?.summary).toBe('The upstream work has no work items yet, and the need-by date is in 18 days.');
  });

  it('announces delivery once', () => {
    const done = evaluation({ status: 'done' });
    const drafts = decideAlerts(DEP, evaluation(), done, SETTINGS);
    expect(drafts.map((d) => d.type)).toEqual(['delivered']);
    expect(decideAlerts(DEP, done, done, SETTINGS)).toEqual([]);
  });

  it('records recovery in the panel without a comment', () => {
    const prev = evaluation({ status: 'atRisk', reasons: ['slackLow'], slackDays: 2 });
    const drafts = decideAlerts(DEP, prev, evaluation(), SETTINGS);
    expect(drafts).toEqual([expect.objectContaining({ type: 'recovered', notify: false })]);
  });

  it('uses stable dedupe keys', () => {
    const prev = evaluation();
    const next = evaluation({ forecast: '2027-02-10', slackDays: -11, status: 'late', reasons: ['late'] });
    expect(decideAlerts(DEP, prev, next, SETTINGS)[0]?.dedupeKey).toBe('dep-1:slip:2027-02-10');
  });
});

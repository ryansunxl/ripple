import type { Evaluation, Settings, UpstreamIssue } from '../types';
import { DEFAULT_SETTINGS } from '../types';

export const NOW = new Date('2027-01-05T12:00:00Z');
export const SETTINGS: Settings = { ...DEFAULT_SETTINGS };

let seq = 0;
export function issue(overrides: Partial<UpstreamIssue> = {}): UpstreamIssue {
  seq += 1;
  return {
    key: `FUL-${seq}`,
    summary: 'Upstream work',
    statusName: 'In Progress',
    statusCategory: 'indeterminate',
    dueDate: null,
    sprintEndDate: null,
    fixVersionReleaseDate: null,
    hasEstimate: true,
    assigneeAccountId: 'acc-upstream',
    flagged: false,
    openBlockerKeys: [],
    updated: '2027-01-04T09:00:00Z',
    parentKey: 'FUL-1',
    ...overrides,
  };
}

export function evaluation(overrides: Partial<Evaluation> = {}): Evaluation {
  return {
    forecast: '2027-01-20',
    slackDays: 10,
    daysToNeed: 25,
    status: 'onTrack',
    reasons: [],
    maturity: { total: 1, scheduled: 1, estimated: 1, done: 0 },
    unscheduledCount: 0,
    blockedKeys: [],
    staleKeys: [],
    evaluatedAt: NOW.toISOString(),
    ...overrides,
  };
}

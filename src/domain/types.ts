/**
 * Core domain types. Nothing in src/domain imports Forge: everything here is
 * pure and unit-tested. See docs/requirements.md §5 for the concept.
 */

export type ScopeType = 'issue' | 'epic' | 'jql' | 'confluencePage';

/** The upstream work a dependency follows. */
export interface Scope {
  type: ScopeType;
  /** Issue key, epic key, JQL string, or Confluence page id. */
  value: string;
}

export type Status = 'onTrack' | 'atRisk' | 'late' | 'unknown' | 'done';

export type RiskReason = 'late' | 'slackLow' | 'blocked' | 'notScheduled' | 'stale';

export interface Maturity {
  total: number;
  /** Has a forecast (due date, sprint, or release), or is done. */
  scheduled: number;
  /** Has an estimate, or is done. */
  estimated: number;
  done: number;
}

export interface Evaluation {
  /** Latest forecast among open upstream items (YYYY-MM-DD), or null if none are scheduled. */
  forecast: string | null;
  /** needBy − forecast in days. Negative means late. */
  slackDays: number | null;
  /** needBy − today in days. */
  daysToNeed: number;
  status: Status;
  reasons: RiskReason[];
  maturity: Maturity;
  unscheduledCount: number;
  blockedKeys: string[];
  staleKeys: string[];
  /** ISO datetime. */
  evaluatedAt: string;
}

/** The core record: "my item needs their work by a date, for a reason". */
export interface Dependency {
  id: string;
  ownerAccountId: string;
  program?: string;
  downstreamKey: string;
  scope: Scope;
  /** YYYY-MM-DD */
  needBy: string;
  /** One sentence: what the downstream team needs from the upstream work. */
  need: string;
  /** ISO datetime. */
  createdAt: string;
  evaluation?: Evaluation;
}

/** A snapshot of one upstream Jira work item, reduced to what risk evaluation needs. */
export interface UpstreamIssue {
  key: string;
  summary: string;
  statusName: string;
  statusCategory: 'new' | 'indeterminate' | 'done';
  /** YYYY-MM-DD */
  dueDate: string | null;
  /** YYYY-MM-DD, end of the active or next future sprint. */
  sprintEndDate: string | null;
  /** YYYY-MM-DD, earliest release date among fix versions. */
  fixVersionReleaseDate: string | null;
  hasEstimate: boolean;
  assigneeAccountId: string | null;
  flagged: boolean;
  /** Keys of unresolved issues linked as "is blocked by". */
  openBlockerKeys: string[];
  /** ISO datetime of the last update. */
  updated: string;
  parentKey: string | null;
}

export type AlertType =
  | 'blocked'
  | 'slip'
  | 'stale'
  | 'notScheduled'
  | 'delivered'
  | 'recovered'
  | 'impact'
  | 'possibleImpact';

export type Impact = 'high' | 'medium';

export interface Alert {
  id: string;
  dependencyId: string;
  downstreamKey: string;
  upstreamKey: string | null;
  type: AlertType;
  summary: string;
  reason?: string;
  quote?: string;
  impact?: Impact;
  changedBy?: string;
  /** ISO datetime. */
  createdAt: string;
  dedupeKey: string;
  /** Whether a comment was posted on the downstream issue. */
  notified: boolean;
  feedback?: 'up' | 'down';
}

export type CommentDetail = 'minimal' | 'full';

export interface Settings {
  /** Alert when slack drops below this many days. */
  slackWarnDays: number;
  /** Open upstream items with no update for this many days are stale. */
  staleDays: number;
  /** Flag unscheduled upstream work once the need-by date is this close. */
  notScheduledDays: number;
  /**
   * What alert comments on downstream issues reveal about upstream work.
   * 'minimal' is the default because commenters' audiences may not be able to
   * browse the upstream project (NFR1).
   */
  commentDetail: CommentDetail;
  /** Optional custom field id holding acceptance criteria (NFR5: never hardcoded). */
  acceptanceCriteriaFieldId?: string;
  /** Set when the first AI verdict arrives through the web trigger. */
  aiConnectedAt?: string;
}

export const DEFAULT_SETTINGS: Settings = {
  slackWarnDays: 5,
  staleDays: 7,
  notScheduledDays: 21,
  commentDetail: 'minimal',
};

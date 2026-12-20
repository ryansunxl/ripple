import { daysBetween, laterDay, toDay } from './dates';
import type { Evaluation, RiskReason, Scope, Settings, Status, UpstreamIssue } from './types';

/**
 * The items whose schedules matter. For an epic scope that has children, the
 * epic itself only counts if it carries its own forecast: epics rarely have due
 * dates, and an undated epic must not make groomed work look unscheduled.
 */
export function issuesForRisk(scope: Scope, issues: UpstreamIssue[]): UpstreamIssue[] {
  if (scope.type !== 'epic') return issues;
  const epicKey = scope.value.trim();
  const children = issues.filter((i) => i.key !== epicKey);
  if (children.length === 0) return issues;
  const epic = issues.find((i) => i.key === epicKey);
  return epic && issueForecast(epic) !== null ? [...children, epic] : children;
}

/** Forecast for one item: due date → sprint end → release date → unknown. */
export function issueForecast(issue: UpstreamIssue): string | null {
  return issue.dueDate ?? issue.sprintEndDate ?? issue.fixVersionReleaseDate ?? null;
}

export function isBlocked(issue: UpstreamIssue): boolean {
  return issue.flagged || issue.openBlockerKeys.length > 0 || /\bblocked\b/i.test(issue.statusName);
}

export interface RiskInput {
  needBy: string;
  issues: UpstreamIssue[];
  settings: Pick<Settings, 'slackWarnDays' | 'staleDays' | 'notScheduledDays'>;
  now: Date;
}

/**
 * Evaluates upstream work against a need-by date (docs/architecture.md §5.2).
 * Status precedence: done > late > atRisk > unknown > onTrack.
 */
export function evaluateRisk({ needBy, issues, settings, now }: RiskInput): Evaluation {
  const today = toDay(now);
  const open = issues.filter((i) => i.statusCategory !== 'done');
  const doneCount = issues.length - open.length;

  const openForecasts = open.map(issueForecast);
  const known = openForecasts.filter((f): f is string => f !== null);
  const unscheduledCount = openForecasts.length - known.length;
  const forecast = known.length > 0 ? known.reduce(laterDay) : null;
  const slackDays = forecast !== null ? daysBetween(forecast, needBy) : null;
  const daysToNeed = daysBetween(today, needBy);

  const blockedKeys = open.filter(isBlocked).map((i) => i.key);
  const staleKeys = open
    .filter((i) => daysBetween(toDay(i.updated), today) >= settings.staleDays)
    .map((i) => i.key);

  const maturity = {
    total: issues.length,
    done: doneCount,
    scheduled: issues.length - unscheduledCount,
    estimated: issues.filter((i) => i.hasEstimate || i.statusCategory === 'done').length,
  };

  const reasons: RiskReason[] = [];
  let status: Status;

  if (issues.length > 0 && open.length === 0) {
    status = 'done';
  } else {
    if ((slackDays !== null && slackDays < 0) || daysToNeed < 0) {
      reasons.push('late');
    } else if (slackDays !== null && slackDays < settings.slackWarnDays) {
      reasons.push('slackLow');
    }
    if (blockedKeys.length > 0) reasons.push('blocked');
    if (daysToNeed <= settings.notScheduledDays && (issues.length === 0 || unscheduledCount > 0)) {
      reasons.push('notScheduled');
    }
    if (staleKeys.length > 0) reasons.push('stale');

    if (reasons.includes('late')) status = 'late';
    else if (reasons.length > 0) status = 'atRisk';
    else if (forecast === null) status = 'unknown';
    else status = 'onTrack';
  }

  return {
    forecast,
    slackDays,
    daysToNeed,
    status,
    reasons,
    maturity,
    unscheduledCount,
    blockedKeys,
    staleKeys,
    evaluatedAt: now.toISOString(),
  };
}

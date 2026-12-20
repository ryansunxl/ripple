import type { AlertType, Dependency, Evaluation, RiskReason, Settings } from './types';

export interface AlertDraft {
  type: AlertType;
  upstreamKey: string | null;
  summary: string;
  /** Post an @mention comment on the downstream issue (otherwise panel only). */
  notify: boolean;
  dedupeKey: string;
}

const plural = (n: number, word: string) => `${n} ${word}${Math.abs(n) === 1 ? '' : 's'}`;
const isAre = (n: number) => (n === 1 ? 'is' : 'are');
const slackPhrase = (slack: number) =>
  slack >= 0 ? `${plural(slack, 'day')} of slack` : `${plural(-slack, 'day')} late`;

function slipSummary(dep: Pick<Dependency, 'needBy'>, next: Evaluation): string {
  const { forecast, slackDays } = next;
  if (forecast === null || slackDays === null) {
    return `The need-by date (${dep.needBy}) has passed and the upstream work isn't done.`;
  }
  if (slackDays < 0) {
    return `Forecast moved to ${forecast}, ${plural(-slackDays, 'day')} after the need-by date (${dep.needBy}).`;
  }
  return `Forecast moved to ${forecast}, only ${plural(slackDays, 'day')} before the need-by date (${dep.needBy}).`;
}

function reasonDraft(
  dep: Pick<Dependency, 'id' | 'needBy'>,
  reason: RiskReason,
  next: Evaluation,
  settings: Pick<Settings, 'staleDays'>,
  upstreamKey: string | null,
): AlertDraft {
  switch (reason) {
    case 'late':
    case 'slackLow':
      return {
        type: 'slip',
        upstreamKey,
        summary: slipSummary(dep, next),
        notify: true,
        dedupeKey: `${dep.id}:slip:${next.forecast ?? 'none'}`,
      };
    case 'blocked': {
      const keys = next.blockedKeys;
      return {
        type: 'blocked',
        upstreamKey: keys[0] ?? upstreamKey,
        summary: `${keys.join(', ')} ${isAre(keys.length)} blocked.`,
        notify: true,
        dedupeKey: `${dep.id}:blocked:${[...keys].sort().join(',')}`,
      };
    }
    case 'notScheduled':
      return {
        type: 'notScheduled',
        upstreamKey,
        summary:
          next.maturity.total === 0
            ? `The upstream work has no work items yet, and the need-by date is in ${plural(next.daysToNeed, 'day')}.`
            : `${plural(next.unscheduledCount, 'upstream item')} ${isAre(next.unscheduledCount)} not scheduled (no due date, sprint, or release), and the need-by date is in ${plural(next.daysToNeed, 'day')}.`,
        notify: true,
        dedupeKey: `${dep.id}:notScheduled`,
      };
    case 'stale': {
      const keys = next.staleKeys;
      return {
        type: 'stale',
        upstreamKey: keys[0] ?? upstreamKey,
        summary: `${keys.join(', ')} ${keys.length === 1 ? 'has' : 'have'} had no activity for at least ${plural(settings.staleDays, 'day')}.`,
        notify: true,
        dedupeKey: `${dep.id}:stale:${[...keys].sort().join(',')}`,
      };
    }
  }
}

/** Treat 'late' and 'slackLow' as one family so moving between them is a single slip. */
const family = (r: RiskReason): string => (r === 'late' || r === 'slackLow' ? 'slip' : r);

/**
 * Decides which alerts a re-evaluation produces (docs/architecture.md §5.3).
 * Alerts fire on transitions, not on states, so a dependency that stays at
 * risk does not alert again on every event.
 */
export function decideAlerts(
  dep: Pick<Dependency, 'id' | 'needBy'>,
  prev: Evaluation | undefined,
  next: Evaluation,
  settings: Pick<Settings, 'slackWarnDays' | 'staleDays'>,
  upstreamKey: string | null = null,
): AlertDraft[] {
  // The first evaluation is shown in the panel; it is not news.
  if (!prev) return [];

  if (next.status === 'done') {
    return prev.status === 'done'
      ? []
      : [
          {
            type: 'delivered',
            upstreamKey,
            summary: 'All upstream work in scope is done.',
            notify: true,
            dedupeKey: `${dep.id}:delivered`,
          },
        ];
  }

  const drafts: AlertDraft[] = [];
  const prevFamilies = new Set(prev.reasons.map(family));

  for (const reason of next.reasons) {
    if (!prevFamilies.has(family(reason))) {
      drafts.push(reasonDraft(dep, reason, next, settings, upstreamKey));
    }
  }

  // Already slipping, but the forecast slipped further by a material amount.
  const hasSlip = drafts.some((d) => d.type === 'slip');
  if (
    !hasSlip &&
    prev.slackDays !== null &&
    next.slackDays !== null &&
    prev.slackDays - next.slackDays >= settings.slackWarnDays
  ) {
    drafts.push({
      type: 'slip',
      upstreamKey,
      summary: `Slipped further: from ${slackPhrase(prev.slackDays)} to ${slackPhrase(next.slackDays)} (forecast ${next.forecast}, need-by ${dep.needBy}).`,
      notify: true,
      dedupeKey: `${dep.id}:slip:${next.forecast ?? 'none'}`,
    });
  }

  // Still blocked, but by something new.
  if (prevFamilies.has('blocked') && next.reasons.includes('blocked')) {
    const newlyBlocked = next.blockedKeys.filter((k) => !prev.blockedKeys.includes(k));
    if (newlyBlocked.length > 0) {
      drafts.push({
        type: 'blocked',
        upstreamKey: newlyBlocked[0] ?? upstreamKey,
        summary: `${newlyBlocked.join(', ')} ${isAre(newlyBlocked.length)} now blocked.`,
        notify: true,
        dedupeKey: `${dep.id}:blocked:${[...next.blockedKeys].sort().join(',')}`,
      });
    }
  }

  if ((prev.status === 'atRisk' || prev.status === 'late') && next.status === 'onTrack') {
    drafts.push({
      type: 'recovered',
      upstreamKey,
      summary: `Back on track: forecast ${next.forecast}, ${slackPhrase(next.slackDays ?? 0)}.`,
      notify: false,
      dedupeKey: `${dep.id}:recovered:${next.forecast ?? 'none'}`,
    });
  }

  return drafts;
}

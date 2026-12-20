/**
 * The evaluation engine: re-evaluate a dependency, keep scope membership and
 * the `ripple.followed` issue property in sync, and record alerts.
 */

import { alertCommentAdf } from '../domain/adf';
import { decideAlerts, type AlertDraft } from '../domain/alerts';
import { evaluateRisk, issuesForRisk } from '../domain/risk';
import { scopeJql } from '../domain/scope';
import type { Alert, Dependency, Evaluation, Impact, Settings } from '../domain/types';
import type { Services } from './ports';

const DEDUPE_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface AlertInput extends AlertDraft {
  reason?: string;
  quote?: string;
  impact?: Impact;
  changedBy?: string;
}

/**
 * Stores an alert unless an identical one was raised in the last 24 hours, and
 * posts the @mention comment when the draft asks for one. Returns the stored
 * alert, or undefined when deduplicated.
 */
export async function recordAlert(
  s: Services,
  dep: Dependency,
  settings: Settings,
  input: AlertInput,
): Promise<Alert | undefined> {
  const now = s.clock.now();
  const since = new Date(now.getTime() - DEDUPE_WINDOW_MS).toISOString();
  if (await s.store.findAlertByDedupe(input.dedupeKey, since)) return undefined;

  let notified = false;
  if (input.notify) {
    try {
      await s.jira.addComment(
        dep.downstreamKey,
        alertCommentAdf({
          ownerAccountId: dep.ownerAccountId,
          upstreamKey: input.upstreamKey,
          type: input.type,
          summary: input.summary,
          detail: settings.commentDetail,
        }),
      );
      notified = true;
    } catch (error) {
      s.log('Failed to post alert comment', { downstreamKey: dep.downstreamKey, error: String(error) });
    }
  }

  const alert: Alert = {
    id: s.ids.next(),
    dependencyId: dep.id,
    downstreamKey: dep.downstreamKey,
    upstreamKey: input.upstreamKey,
    type: input.type,
    summary: input.summary,
    ...(input.reason !== undefined && { reason: input.reason }),
    ...(input.quote !== undefined && { quote: input.quote }),
    ...(input.impact !== undefined && { impact: input.impact }),
    ...(input.changedBy !== undefined && { changedBy: input.changedBy }),
    createdAt: now.toISOString(),
    dedupeKey: input.dedupeKey,
    notified,
  };
  await s.store.addAlert(alert);
  return alert;
}

/** Updates scope membership and the followed property on Jira issues. */
export async function syncMembers(s: Services, dependencyId: string, keys: string[]): Promise<void> {
  const { added, removed } = await s.store.setMembers(dependencyId, keys);
  for (const key of added) {
    await s.jira.setFollowed(key, true).catch((e) => s.log('setFollowed failed', { key, error: String(e) }));
  }
  for (const key of removed) {
    const stillFollowed = (await s.store.listDependencyIdsByMember(key)).length > 0;
    if (!stillFollowed) {
      await s.jira.setFollowed(key, false).catch((e) => s.log('clear followed failed', { key, error: String(e) }));
    }
  }
}

export interface ReevaluateResult {
  evaluation?: Evaluation;
  alerts: Alert[];
}

/** Re-reads the dependency's scope from Jira and records any resulting alerts. */
export async function reevaluate(
  s: Services,
  dep: Dependency,
  context: { upstreamKey?: string | null; changedBy?: string } = {},
): Promise<ReevaluateResult> {
  const jql = scopeJql(dep.scope);
  if (jql === null) {
    // Confluence scopes are a "Should" (requirements R1); not evaluated yet.
    return { alerts: [] };
  }
  const settings = await s.store.getSettings();
  const issues = await s.jira.searchUpstream(jql);
  const evaluation = evaluateRisk({
    needBy: dep.needBy,
    issues: issuesForRisk(dep.scope, issues),
    settings,
    now: s.clock.now(),
  });
  const drafts = decideAlerts(dep, dep.evaluation, evaluation, settings, context.upstreamKey ?? null);

  await syncMembers(
    s,
    dep.id,
    issues.map((i) => i.key),
  );
  const updated: Dependency = { ...dep, evaluation };
  await s.store.saveDependency(updated);

  const alerts: Alert[] = [];
  for (const draft of drafts) {
    const alert = await recordAlert(s, updated, settings, {
      ...draft,
      ...(context.changedBy !== undefined && { changedBy: context.changedBy }),
    });
    if (alert) alerts.push(alert);
  }
  return { evaluation, alerts };
}

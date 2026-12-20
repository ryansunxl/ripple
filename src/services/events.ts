/**
 * Handles Jira issue events from the Forge trigger (docs/architecture.md §5).
 */

import { shortHash } from '../domain/hash';
import { findPossibleImpact } from '../domain/keywords';
import { scopeContainsJql, scopeCoversLocally } from '../domain/scope';
import type { Dependency } from '../domain/types';
import { recordAlert, reevaluate } from './engine';
import type { Services } from './ports';

export type IssueEventKind = 'created' | 'updated' | 'commented';

export interface IssueEventInput {
  kind: IssueEventKind;
  issueKey: string;
  parentKey: string | null;
  /** accountId of whoever made the change. */
  actorAccountId?: string;
  /** Lower-cased changelog field names (updated events). */
  changedFields: string[];
  /** New comment text, or new description / acceptance-criteria text. */
  changedText: string;
}

/** Dependencies whose scope includes the issue, by membership, key, parent, or JQL. */
export async function findAffectedDependencies(
  s: Services,
  issue: { key: string; parentKey: string | null },
): Promise<Dependency[]> {
  const found = new Map<string, Dependency>();
  const add = (dep: Dependency | undefined) => {
    if (dep) found.set(dep.id, dep);
  };

  for (const id of await s.store.listDependencyIdsByMember(issue.key)) {
    add(await s.store.getDependency(id));
  }

  const byValue = [
    ...(await s.store.listDependenciesByScopeValue(issue.key)),
    ...(issue.parentKey ? await s.store.listDependenciesByScopeValue(issue.parentKey) : []),
  ];
  for (const dep of byValue) {
    if (scopeCoversLocally(dep.scope, issue)) add(dep);
  }

  // JQL scopes need Jira to answer. One small query per JQL dependency is fine
  // at hackathon scale (docs/architecture.md §12).
  for (const dep of await s.store.listDependenciesByScopeType('jql')) {
    if (found.has(dep.id)) continue;
    const jql = scopeContainsJql(dep.scope, issue.key);
    if (!jql) continue;
    try {
      if ((await s.jira.searchKeys(jql, 1)).length > 0) add(dep);
    } catch (error) {
      s.log('JQL scope check failed', { dependencyId: dep.id, error: String(error) });
    }
  }

  return [...found.values()];
}

export interface IssueEventResult {
  dependencies: number;
  alerts: number;
}

export async function handleIssueEvent(s: Services, input: IssueEventInput): Promise<IssueEventResult> {
  const deps = await findAffectedDependencies(s, { key: input.issueKey, parentKey: input.parentKey });
  if (deps.length === 0) return { dependencies: 0, alerts: 0 };

  let alerts = 0;
  const context = {
    upstreamKey: input.issueKey,
    ...(input.actorAccountId !== undefined && { changedBy: input.actorAccountId }),
  };

  // Comments don't move schedules; creations and updates might.
  if (input.kind !== 'commented') {
    for (const dep of deps) {
      try {
        alerts += (await reevaluate(s, dep, context)).alerts.length;
      } catch (error) {
        s.log('Re-evaluation failed', { dependencyId: dep.id, error: String(error) });
      }
    }
  }

  // Keyword fallback for "changes that matter" (requirements R4) while the
  // Rovo Automation rule isn't connected. Once it is, the agent judges instead.
  if (input.changedText.trim()) {
    const settings = await s.store.getSettings();
    if (!settings.aiConnectedAt) {
      for (const dep of deps) {
        const match = findPossibleImpact(dep.need, input.changedText);
        if (!match) continue;
        const fresh = (await s.store.getDependency(dep.id)) ?? dep;
        const alert = await recordAlert(s, fresh, settings, {
          type: 'possibleImpact',
          upstreamKey: input.issueKey,
          summary: `${input.issueKey} mentions ${match.terms.join(', ')}, which this item needs.`,
          reason: `Matched: ${match.terms.join(', ')}`,
          quote: match.snippet,
          notify: false,
          dedupeKey: `${dep.id}:possibleImpact:${input.issueKey}:${shortHash(match.snippet)}`,
          ...(context.changedBy !== undefined && { changedBy: context.changedBy }),
        });
        if (alert) alerts += 1;
      }
    }
  }

  return { dependencies: deps.length, alerts };
}

/** Daily sweep: time alone can make work stale or unscheduled-too-close. */
export async function evaluateAll(s: Services, budgetMs: number): Promise<{ evaluated: number; skipped: number }> {
  const started = s.clock.now().getTime();
  const deps = await s.store.listAllDependencies();
  // Oldest evaluations first, so a time-boxed run makes progress across days.
  deps.sort((a, b) => (a.evaluation?.evaluatedAt ?? '').localeCompare(b.evaluation?.evaluatedAt ?? ''));
  let evaluated = 0;
  for (const dep of deps) {
    if (s.clock.now().getTime() - started > budgetMs) break;
    try {
      await reevaluate(s, dep);
      evaluated += 1;
    } catch (error) {
      s.log('Daily re-evaluation failed', { dependencyId: dep.id, error: String(error) });
    }
  }
  return { evaluated, skipped: deps.length - evaluated };
}

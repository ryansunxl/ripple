/**
 * Applies AI verdicts that the Jira Automation rule sends to the web trigger
 * (docs/architecture.md §6.2). The agent's output is never trusted blindly:
 * only verdicts about real dependents of the changed issue are kept.
 */

import { shortHash } from '../domain/hash';
import type { Dependency } from '../domain/types';
import type { VerdictPayload } from '../domain/verdict';
import { recordAlert } from './engine';
import type { Services } from './ports';

export interface VerdictResult {
  accepted: number;
  ignored: number;
}

export async function applyVerdicts(s: Services, payload: VerdictPayload): Promise<VerdictResult> {
  const settings = await s.store.getSettings();
  if (!settings.aiConnectedAt) {
    await s.store.saveSettings({ ...settings, aiConnectedAt: s.clock.now().toISOString() });
  }

  const ids = await s.store.listDependencyIdsByMember(payload.issueKey);
  const deps = (await Promise.all(ids.map((id) => s.store.getDependency(id)))).filter(
    (d): d is Dependency => d !== undefined,
  );

  let accepted = 0;
  let ignored = 0;
  for (const verdict of payload.verdicts) {
    const matching = deps.filter((d) => d.downstreamKey === verdict.downstreamKey);
    if (verdict.impact === 'none' || matching.length === 0) {
      ignored += 1;
      continue;
    }
    for (const dep of matching) {
      const alert = await recordAlert(s, dep, settings, {
        type: 'impact',
        upstreamKey: payload.issueKey,
        summary: verdict.reason
          ? `${payload.issueKey}: ${verdict.reason}`
          : `${payload.issueKey} changed something this item needs.`,
        reason: verdict.reason,
        quote: verdict.quote,
        impact: verdict.impact,
        notify: verdict.impact === 'high',
        dedupeKey: `${dep.id}:impact:${payload.issueKey}:${shortHash(verdict.quote || verdict.reason)}`,
      });
      if (alert) accepted += 1;
      else ignored += 1;
    }
  }
  return { accepted, ignored };
}

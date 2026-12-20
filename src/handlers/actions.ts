/**
 * Rovo actions (manifest `action` modules), also exposed as MCP tools via
 * `rovo:mcp`. They run from chat and MCP. The Automation rule doesn't rely on
 * them (agents started by Automation can't reliably run actions, ROVO-1148): it
 * fetches dependents from the web trigger instead (docs/architecture.md §6.1, §7).
 *
 * Permission model: when a user is present (chat, MCP), results are filtered to
 * downstream items that user can browse. With no user, results are unfiltered.
 */

import { userJira, appServices } from '../infra/runtime';
import type { LinkKind } from '../services/ports';
import {
  confirmRelated,
  findRelated,
  followWork,
  getDependents,
  getRisk,
  getUpstreamChanges,
  UserError,
} from '../services/dependencies';
import type { ScopeType } from '../domain/types';

/* eslint-disable @typescript-eslint/no-explicit-any -- action payloads are loosely typed. */
type Payload = Record<string, any> & { context?: any };

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const keyOf = (v: unknown) => str(v).toUpperCase();
const accountIdOf = (payload: Payload, context?: any): string | undefined =>
  payload.context?.accountId ?? context?.principal?.accountId ?? context?.accountId ?? undefined;
const issueKeyOf = (payload: Payload) => keyOf(payload.issueKey) || keyOf(payload.context?.jira?.issueKey);

async function guard<T>(fn: () => Promise<T>): Promise<T | { error: string }> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof UserError) return { error: error.message };
    console.error('[ripple] action failed', error);
    return { error: 'Ripple hit an unexpected error. Try again, or check the app logs.' };
  }
}

/** Keeps only rows whose downstream item the user can browse. */
async function visibleTo<T extends { downstreamKey: string }>(accountId: string | undefined, rows: T[]) {
  if (!accountId) return rows;
  const visible = await userJira().visibleKeys(rows.map((r) => r.downstreamKey));
  return rows.filter((r) => visible.has(r.downstreamKey));
}

export async function getDependentsAction(payload: Payload, context?: any) {
  return guard(async () => {
    const issueKey = issueKeyOf(payload);
    if (!issueKey) throw new UserError('Give an upstream work item key, like FUL-14.');
    const rows = await visibleTo(accountIdOf(payload, context), await getDependents(appServices(), issueKey));
    return { issueKey, dependents: rows };
  });
}

export async function getRiskAction(payload: Payload, context?: any) {
  return guard(async () => {
    const issueKey = issueKeyOf(payload);
    const program = str(payload.program);
    const summary = await getRisk(appServices(), { ...(issueKey && { issueKey }), ...(program && { program }) });
    const dependencies = await visibleTo(accountIdOf(payload, context), summary.dependencies);
    const counts: Record<string, number> = {};
    for (const d of dependencies) counts[d.status] = (counts[d.status] ?? 0) + 1;
    return { dependencies, counts };
  });
}

export async function getUpstreamChangesAction(payload: Payload, context?: any) {
  return guard(async () => {
    const downstreamKey = keyOf(payload.downstreamKey) || keyOf(payload.context?.jira?.issueKey);
    const program = str(payload.program);
    const sinceDays = Number(payload.sinceDays) || 7;
    const alerts = await getUpstreamChanges(appServices(), {
      ...(downstreamKey && { downstreamKey }),
      ...(program && { program }),
      sinceDays,
    });
    const changes = (await visibleTo(accountIdOf(payload, context), alerts)).map((a) => ({
      downstreamKey: a.downstreamKey,
      upstreamKey: a.upstreamKey,
      type: a.type,
      summary: a.summary,
      reason: a.reason,
      quote: a.quote,
      createdAt: a.createdAt,
    }));
    return { sinceDays, changes };
  });
}

export async function findRelatedAction(payload: Payload) {
  return guard(async () => {
    const issueKey = issueKeyOf(payload);
    if (!issueKey) throw new UserError('Give the downstream work item key, like NW-88.');
    const projectKeys = str(payload.projectKeys)
      .split(/[\s,]+/)
      .map((p) => p.toUpperCase())
      .filter(Boolean);
    return { issueKey, candidates: await findRelated(appServices(), userJira(), issueKey, projectKeys) };
  });
}

export async function followWorkAction(payload: Payload, context?: any) {
  return guard(async () => {
    const ownerAccountId = accountIdOf(payload, context);
    if (!ownerAccountId) throw new UserError('Following work needs a signed-in user.');
    const dep = await followWork(appServices(), userJira(), {
      ownerAccountId,
      downstreamKey: keyOf(payload.downstreamKey) || issueKeyOf(payload),
      scope: { type: (str(payload.scopeType) || 'epic') as ScopeType, value: str(payload.scopeValue) },
      needBy: str(payload.needBy),
      need: str(payload.need),
      ...(str(payload.program) && { program: str(payload.program) }),
    });
    return { followed: true, dependency: dep };
  });
}

export async function confirmLinkAction(payload: Payload, context?: any) {
  return guard(async () => {
    const ownerAccountId = accountIdOf(payload, context);
    if (!ownerAccountId) throw new UserError('Linking work needs a signed-in user.');
    const kind: LinkKind = str(payload.linkType) === 'blockedBy' ? 'blockedBy' : 'relates';
    const dep = await confirmRelated(appServices(), userJira(), {
      ownerAccountId,
      downstreamKey: keyOf(payload.downstreamKey) || issueKeyOf(payload),
      upstreamKey: keyOf(payload.upstreamKey),
      kind,
      needBy: str(payload.needBy),
      need: str(payload.need),
    });
    return { linked: true, dependency: dep };
  });
}

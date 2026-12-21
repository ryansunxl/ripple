/**
 * Creating, removing and reading dependencies: shared by the UI resolvers and
 * the Rovo actions so both behave identically.
 */

import { isDay } from '../domain/dates';
import { ISSUE_KEY, validateScope } from '../domain/scope';
import { candidateJql, rankCandidates, type ScoredCandidate } from '../domain/suggest';
import type { Alert, Dependency, Scope } from '../domain/types';
import { reevaluate, syncMembers } from './engine';
import type { JiraPort, LinkKind, Services } from './ports';

export class UserError extends Error {}

const MAX_NEED = 300;
const MAX_PROGRAM = 60;

export interface FollowInput {
  ownerAccountId: string;
  downstreamKey: string;
  scope: Scope;
  needBy: string;
  need: string;
  program?: string;
}

export function validateFollowInput(input: FollowInput): string | null {
  if (!ISSUE_KEY.test(input.downstreamKey)) return `"${input.downstreamKey}" is not a work item key.`;
  const scopeError = validateScope(input.scope);
  if (scopeError) return scopeError;
  if (input.scope.type !== 'jql' && input.scope.value.trim() === input.downstreamKey) {
    return 'A work item cannot depend on itself.';
  }
  if (!isDay(input.needBy)) return 'Need-by must be a date (YYYY-MM-DD).';
  if (!input.need.trim()) return 'Say what you need from them, in one sentence.';
  if (input.need.length > MAX_NEED) return `"What I need" must be at most ${MAX_NEED} characters.`;
  if ((input.program ?? '').length > MAX_PROGRAM) return `Program must be at most ${MAX_PROGRAM} characters.`;
  return null;
}

/**
 * Creates a dependency and evaluates it once. The first evaluation produces no
 * alerts; it just fills the panel.
 *
 * `asUser` is the Jira port acting as the requesting user. It's used to check
 * that the user can see the upstream work before the app starts following it.
 */
export async function followWork(s: Services, asUser: JiraPort, input: FollowInput): Promise<Dependency> {
  const normalized: FollowInput = {
    ...input,
    downstreamKey: input.downstreamKey.trim().toUpperCase(),
    scope: {
      type: input.scope.type,
      value: input.scope.type === 'jql' ? input.scope.value.trim() : input.scope.value.trim().toUpperCase(),
    },
    need: input.need.trim(),
    ...(input.program?.trim() ? { program: input.program.trim() } : {}),
  };
  const error = validateFollowInput(normalized);
  if (error) throw new UserError(error);

  if (normalized.scope.type === 'issue' || normalized.scope.type === 'epic') {
    if (!(await asUser.getBasics(normalized.scope.value))) {
      throw new UserError(`${normalized.scope.value} doesn't exist or you can't see it.`);
    }
  } else if (normalized.scope.type === 'jql') {
    try {
      await asUser.searchKeys(`(${normalized.scope.value})`, 1);
    } catch {
      throw new UserError("That JQL didn't run. Check it in Jira's issue search first.");
    }
  }

  const { program, ...rest } = normalized;
  const dep: Dependency = {
    id: s.ids.next(),
    ...rest,
    ...(program ? { program } : {}),
    createdAt: s.clock.now().toISOString(),
  };
  await s.store.saveDependency(dep);
  const { evaluation } = await reevaluate(s, dep);
  return evaluation ? { ...dep, evaluation } : dep;
}

export async function unfollow(s: Services, id: string, accountId: string): Promise<void> {
  const dep = await s.store.getDependency(id);
  if (!dep) return;
  if (dep.ownerAccountId !== accountId) throw new UserError('Only the person who created this dependency can remove it.');
  await syncMembers(s, id, []);
  await s.store.deleteDependency(id);
}

export interface DependentView {
  dependencyId: string;
  downstreamKey: string;
  needBy: string;
  need: string;
  status: string;
  slackDays: number | null;
  forecast: string | null;
}

/** Who depends on this upstream item (requirements R8, Rovo action getDependents). */
export async function getDependents(s: Services, upstreamKey: string): Promise<DependentView[]> {
  const ids = await s.store.listDependencyIdsByMember(upstreamKey);
  const deps = (await Promise.all(ids.map((id) => s.store.getDependency(id)))).filter(
    (d): d is Dependency => d !== undefined,
  );
  return deps.map((d) => ({
    dependencyId: d.id,
    downstreamKey: d.downstreamKey,
    needBy: d.needBy,
    need: d.need,
    status: d.evaluation?.status ?? 'unknown',
    slackDays: d.evaluation?.slackDays ?? null,
    forecast: d.evaluation?.forecast ?? null,
  }));
}

export interface RiskSummary {
  dependencies: Array<{
    id: string;
    downstreamKey: string;
    scope: Scope;
    needBy: string;
    need: string;
    program?: string;
    status: string;
    reasons: string[];
    forecast: string | null;
    slackDays: number | null;
  }>;
  counts: Record<string, number>;
}

export async function getRisk(s: Services, filter: { issueKey?: string; program?: string }): Promise<RiskSummary> {
  let deps: Dependency[];
  if (filter.issueKey) deps = await s.store.listDependenciesByDownstream(filter.issueKey.toUpperCase());
  else if (filter.program) deps = await s.store.listDependenciesByProgram(filter.program);
  else deps = await s.store.listAllDependencies();

  const order = ['late', 'atRisk', 'unknown', 'onTrack', 'done'];
  const rows = deps
    .map((d) => ({
      id: d.id,
      downstreamKey: d.downstreamKey,
      scope: d.scope,
      needBy: d.needBy,
      need: d.need,
      ...(d.program ? { program: d.program } : {}),
      status: d.evaluation?.status ?? 'unknown',
      reasons: d.evaluation?.reasons ?? [],
      forecast: d.evaluation?.forecast ?? null,
      slackDays: d.evaluation?.slackDays ?? null,
    }))
    .sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
  const counts: Record<string, number> = {};
  for (const r of rows) counts[r.status] = (counts[r.status] ?? 0) + 1;
  return { dependencies: rows, counts };
}

export async function getUpstreamChanges(
  s: Services,
  filter: { downstreamKey?: string; program?: string; sinceDays?: number },
): Promise<Alert[]> {
  const sinceDays = Math.min(Math.max(filter.sinceDays ?? 7, 1), 90);
  const since = new Date(s.clock.now().getTime() - sinceDays * 86_400_000).toISOString();
  if (filter.downstreamKey) {
    return (await s.store.listAlertsByDownstream(filter.downstreamKey.toUpperCase(), 50)).filter(
      (a) => a.createdAt >= since,
    );
  }
  const alerts = await s.store.listAlertsSince(since, 200);
  if (!filter.program) return alerts;
  const inProgram = new Set((await s.store.listDependenciesByProgram(filter.program)).map((d) => d.id));
  return alerts.filter((a) => inProgram.has(a.dependencyId));
}

/** Related-work suggestions (R5), excluding work already followed or dismissed. */
export async function findRelated(
  s: Services,
  asUser: JiraPort,
  downstreamKey: string,
  projectKeys: string[] = [],
): Promise<ScoredCandidate[]> {
  const downstream = await asUser.getBasics(downstreamKey);
  if (!downstream) throw new UserError(`${downstreamKey} doesn't exist or you can't see it.`);
  const projects = projectKeys.filter((p) => p !== downstream.projectKey);
  const jql = candidateJql(downstream, projects);
  if (!jql) return [];
  const candidates = (await asUser.searchBasics(jql, 50)).filter((c) => c.projectKey !== downstream.projectKey);

  const followed = new Set<string>();
  for (const dep of await s.store.listDependenciesByDownstream(downstream.key)) {
    for (const key of await s.store.listMembers(dep.id)) followed.add(key);
    if (dep.scope.type !== 'jql') followed.add(dep.scope.value);
  }
  const dismissed = await s.store.listDismissed(downstream.key);
  return rankCandidates(downstream, candidates, { exclude: [...followed, ...dismissed] });
}

/** Confirming a suggestion creates a real Jira link and a dependency on that item. */
export async function confirmRelated(
  s: Services,
  asUser: JiraPort,
  input: { ownerAccountId: string; downstreamKey: string; upstreamKey: string; kind: LinkKind; needBy: string; need: string },
): Promise<Dependency> {
  const dep = await followWork(s, asUser, {
    ownerAccountId: input.ownerAccountId,
    downstreamKey: input.downstreamKey,
    scope: { type: 'issue', value: input.upstreamKey },
    needBy: input.needBy,
    need: input.need,
  });
  await asUser.createLink(dep.downstreamKey, dep.scope.value, input.kind);
  return dep;
}

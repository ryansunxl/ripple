/**
 * The seams between Ripple's services and Forge. Production adapters live in
 * src/infra; tests use the in-memory fakes in src/services/__tests__/fakes.ts.
 */

import type { AdfDoc } from '../domain/adf';
import type { IssueBasics } from '../domain/suggest';
import type { Alert, Dependency, Settings, UpstreamIssue } from '../domain/types';

export type LinkKind = 'relates' | 'blockedBy';

export interface JiraPort {
  /** Risk snapshots of every work item matching the JQL. */
  searchUpstream(jql: string, max?: number): Promise<UpstreamIssue[]>;
  searchKeys(jql: string, max?: number): Promise<string[]>;
  searchBasics(jql: string, max?: number): Promise<IssueBasics[]>;
  /** null when the item doesn't exist or isn't visible to the caller. */
  getBasics(issueKey: string): Promise<IssueBasics | null>;
  addComment(issueKey: string, body: AdfDoc): Promise<void>;
  /** Sets or clears the `ripple.followed` issue property used by the Automation rule. */
  setFollowed(issueKey: string, followed: boolean): Promise<void>;
  /** `downstreamKey` relates to / is blocked by `upstreamKey`. */
  createLink(downstreamKey: string, upstreamKey: string, kind: LinkKind): Promise<void>;
}

export interface StorePort {
  getDependency(id: string): Promise<Dependency | undefined>;
  saveDependency(dep: Dependency): Promise<void>;
  deleteDependency(id: string): Promise<void>;
  listDependenciesByDownstream(downstreamKey: string): Promise<Dependency[]>;
  listDependenciesByScopeValue(value: string): Promise<Dependency[]>;
  listDependenciesByScopeType(type: Dependency['scope']['type']): Promise<Dependency[]>;
  listDependenciesByProgram(program: string): Promise<Dependency[]>;
  listAllDependencies(): Promise<Dependency[]>;

  /** Replaces the dependency's member set and reports the difference. */
  setMembers(dependencyId: string, upstreamKeys: string[]): Promise<{ added: string[]; removed: string[] }>;
  listMembers(dependencyId: string): Promise<string[]>;
  listDependencyIdsByMember(upstreamKey: string): Promise<string[]>;

  addAlert(alert: Alert): Promise<void>;
  getAlert(id: string): Promise<Alert | undefined>;
  updateAlert(alert: Alert): Promise<void>;
  /** Most recent alert with this dedupe key created at or after `sinceIso`. */
  findAlertByDedupe(dedupeKey: string, sinceIso: string): Promise<Alert | undefined>;
  /** Newest first. */
  listAlertsByDownstream(downstreamKey: string, limit: number): Promise<Alert[]>;
  /** Newest first. */
  listAlertsSince(sinceIso: string, limit: number): Promise<Alert[]>;

  listDismissed(downstreamKey: string): Promise<string[]>;
  dismiss(downstreamKey: string, upstreamKey: string): Promise<void>;

  getSettings(): Promise<Settings>;
  saveSettings(settings: Settings): Promise<void>;
}

export interface Clock {
  now(): Date;
}

export interface Ids {
  next(): string;
}

export interface Services {
  /** Jira as the app: triggers, scheduled jobs, the web trigger. */
  jira: JiraPort;
  store: StorePort;
  clock: Clock;
  ids: Ids;
  log: (message: string, extra?: unknown) => void;
}

import type { AdfDoc } from '../../domain/adf';
import type { IssueBasics } from '../../domain/suggest';
import { DEFAULT_SETTINGS, type Alert, type Dependency, type Settings, type UpstreamIssue } from '../../domain/types';
import type { Clock, Ids, JiraPort, LinkKind, Services, StorePort } from '../ports';

export class MemoryStore implements StorePort {
  deps = new Map<string, Dependency>();
  members = new Map<string, Set<string>>();
  alerts: Alert[] = [];
  dismissed = new Map<string, Set<string>>();
  settings: Settings = { ...DEFAULT_SETTINGS };

  async getDependency(id: string) {
    const d = this.deps.get(id);
    return d && structuredClone(d);
  }
  async saveDependency(dep: Dependency) {
    this.deps.set(dep.id, structuredClone(dep));
  }
  async deleteDependency(id: string) {
    this.deps.delete(id);
    this.members.delete(id);
  }
  private all() {
    return [...this.deps.values()].map((d) => structuredClone(d));
  }
  async listDependenciesByDownstream(key: string) {
    return this.all().filter((d) => d.downstreamKey === key);
  }
  async listDependenciesByScopeValue(value: string) {
    return this.all().filter((d) => d.scope.value === value);
  }
  async listDependenciesByScopeType(type: Dependency['scope']['type']) {
    return this.all().filter((d) => d.scope.type === type);
  }
  async listDependenciesByProgram(program: string) {
    return this.all().filter((d) => d.program === program);
  }
  async listAllDependencies() {
    return this.all();
  }
  async setMembers(id: string, keys: string[]) {
    const before = this.members.get(id) ?? new Set<string>();
    const after = new Set(keys);
    this.members.set(id, after);
    return {
      added: [...after].filter((k) => !before.has(k)),
      removed: [...before].filter((k) => !after.has(k)),
    };
  }
  async listMembers(id: string) {
    return [...(this.members.get(id) ?? [])];
  }
  async listDependencyIdsByMember(key: string) {
    return [...this.members.entries()].filter(([, keys]) => keys.has(key)).map(([id]) => id);
  }
  async addAlert(alert: Alert) {
    this.alerts.push(structuredClone(alert));
  }
  async getAlert(id: string) {
    return this.alerts.find((a) => a.id === id);
  }
  async updateAlert(alert: Alert) {
    this.alerts = this.alerts.map((a) => (a.id === alert.id ? structuredClone(alert) : a));
  }
  async findAlertByDedupe(dedupeKey: string, sinceIso: string) {
    return this.alerts.find((a) => a.dedupeKey === dedupeKey && a.createdAt >= sinceIso);
  }
  async listAlertsByDownstream(key: string, limit: number) {
    return this.alerts
      .filter((a) => a.downstreamKey === key)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit);
  }
  async listAlertsSince(sinceIso: string, limit: number) {
    return this.alerts
      .filter((a) => a.createdAt >= sinceIso)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit);
  }
  async listDismissed(key: string) {
    return [...(this.dismissed.get(key) ?? [])];
  }
  async dismiss(downstreamKey: string, upstreamKey: string) {
    const set = this.dismissed.get(downstreamKey) ?? new Set<string>();
    set.add(upstreamKey);
    this.dismissed.set(downstreamKey, set);
  }
  async getSettings() {
    return { ...this.settings };
  }
  async saveSettings(settings: Settings) {
    this.settings = { ...settings };
  }
}

/**
 * A fake Jira that understands the JQL shapes Ripple generates for issue and
 * epic scopes: `key = X`, `key = X OR parent = X`, and `(...) AND key = Y`.
 */
export class FakeJira implements JiraPort {
  issues = new Map<string, UpstreamIssue>();
  basics = new Map<string, IssueBasics>();
  comments: Array<{ issueKey: string; body: AdfDoc }> = [];
  followed = new Set<string>();
  links: Array<{ downstreamKey: string; upstreamKey: string; kind: LinkKind }> = [];
  failComments = false;

  put(issue: UpstreamIssue) {
    this.issues.set(issue.key, issue);
  }

  private match(jql: string): UpstreamIssue[] {
    const andKey = /^\((.*)\) AND key = ([A-Z0-9_]+-\d+)$/.exec(jql);
    if (andKey) return this.match(andKey[1]!).filter((i) => i.key === andKey[2]);
    const inner = /^\((.*)\)$/.exec(jql);
    if (inner) return this.match(inner[1]!);
    const epic = /^key = ([A-Z0-9_]+-\d+) OR parent = \1$/.exec(jql);
    if (epic) return [...this.issues.values()].filter((i) => i.key === epic[1] || i.parentKey === epic[1]);
    const key = /^key = ([A-Z0-9_]+-\d+)$/.exec(jql);
    if (key) return [...this.issues.values()].filter((i) => i.key === key[1]);
    throw new Error(`FakeJira can't run JQL: ${jql}`);
  }

  async searchUpstream(jql: string) {
    return this.match(jql).map((i) => structuredClone(i));
  }
  async searchKeys(jql: string, max = 100) {
    return this.match(jql)
      .map((i) => i.key)
      .slice(0, max);
  }
  async searchBasics() {
    return [...this.basics.values()];
  }
  async getBasics(key: string) {
    const b = this.basics.get(key);
    if (b) return b;
    const i = this.issues.get(key);
    return i
      ? {
          key,
          projectKey: key.split('-')[0]!,
          summary: i.summary,
          description: '',
          labels: [],
          components: [],
          fixVersions: [],
          parentKey: i.parentKey,
        }
      : null;
  }
  async addComment(issueKey: string, body: AdfDoc) {
    if (this.failComments) throw new Error('403');
    this.comments.push({ issueKey, body });
  }
  async setFollowed(issueKey: string, followed: boolean) {
    if (followed) this.followed.add(issueKey);
    else this.followed.delete(issueKey);
  }
  async createLink(downstreamKey: string, upstreamKey: string, kind: LinkKind) {
    this.links.push({ downstreamKey, upstreamKey, kind });
  }
}

export class FakeClock implements Clock {
  constructor(public current: Date) {}
  now() {
    return new Date(this.current);
  }
  advanceHours(hours: number) {
    this.current = new Date(this.current.getTime() + hours * 3_600_000);
  }
}

export class SeqIds implements Ids {
  private n = 0;
  next() {
    this.n += 1;
    return `id-${this.n}`;
  }
}

export function makeServices(start = new Date('2027-01-05T12:00:00Z')) {
  const jira = new FakeJira();
  const store = new MemoryStore();
  const clock = new FakeClock(start);
  const logs: Array<{ message: string; extra?: unknown }> = [];
  const services: Services = {
    jira,
    store,
    clock,
    ids: new SeqIds(),
    log: (message, extra) => logs.push({ message, extra }),
  };
  return { services, jira, store, clock, logs };
}

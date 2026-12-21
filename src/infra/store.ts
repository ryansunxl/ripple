/**
 * StorePort over Forge KVS custom entities. Entity and index names must match
 * app.storage.entities in manifest.yml.
 */

import { kvs, WhereConditions } from '@forge/kvs';
import { DEFAULT_SETTINGS, type Alert, type Dependency, type Evaluation, type Settings } from '../domain/types';
import type { StorePort } from '../services/ports';

interface DependencyRecord {
  downstreamKey: string;
  ownerAccountId: string;
  program?: string;
  scopeType: Dependency['scope']['type'];
  scopeValue: string;
  needBy: string;
  /** Required since validateFollowInput; older records may lack it. */
  need?: string;
  createdAt: string;
  evaluation?: Evaluation;
}

interface MembershipRecord {
  dependencyId: string;
  upstreamKey: string;
}

interface AlertRecord extends Omit<Alert, 'id' | 'upstreamKey'> {
  upstreamKey?: string;
}

interface DismissalRecord {
  downstreamKey: string;
  upstreamKey: string;
}

const SETTINGS_KEY = 'settings';
/** Lower bound for "all rows" range queries on ISO-datetime indexes. */
const EPOCH = '1970-01-01T00:00:00.000Z';
const MAX_ROWS = 2000;

const dependencies = () => kvs.entity<DependencyRecord>('dependency');
const memberships = () => kvs.entity<MembershipRecord>('membership');
const alerts = () => kvs.entity<AlertRecord>('alert');
const dismissals = () => kvs.entity<DismissalRecord>('dismissal');

interface Page<T> {
  results: Array<{ key: string; value: T }>;
  nextCursor?: string;
}
interface Pageable<T> {
  limit(n: number): Pageable<T>;
  cursor(c: string): Pageable<T>;
  getMany(): Promise<Page<T>>;
}

async function collect<T>(query: Pageable<T>, max = MAX_ROWS): Promise<Array<{ key: string; value: T }>> {
  const rows: Array<{ key: string; value: T }> = [];
  let cursor: string | undefined;
  do {
    let q = query.limit(100);
    if (cursor) q = q.cursor(cursor);
    const page = await q.getMany();
    rows.push(...page.results);
    cursor = page.nextCursor;
  } while (cursor && rows.length < max);
  return rows;
}

/**
 * KVS custom entities reject an empty string for any attribute
 * (EMPTY_PROPERTY_VALUE), so optional values are left out of the record
 * rather than stored as ''.
 */
export function withoutEmpty<T extends object>(record: T): T {
  return Object.fromEntries(
    Object.entries(record).filter(([, v]) => v !== '' && v !== undefined && v !== null),
  ) as T;
}

const toDependency = (id: string, r: DependencyRecord): Dependency => ({
  id,
  ownerAccountId: r.ownerAccountId,
  ...(r.program ? { program: r.program } : {}),
  downstreamKey: r.downstreamKey,
  scope: { type: r.scopeType, value: r.scopeValue },
  needBy: r.needBy,
  need: r.need ?? '',
  createdAt: r.createdAt,
  ...(r.evaluation ? { evaluation: r.evaluation } : {}),
});

export const toDependencyRecord = (d: Dependency): DependencyRecord =>
  withoutEmpty({
    downstreamKey: d.downstreamKey,
    ownerAccountId: d.ownerAccountId,
    program: d.program,
    scopeType: d.scope.type,
    scopeValue: d.scope.value,
    needBy: d.needBy,
    need: d.need,
    createdAt: d.createdAt,
    evaluation: d.evaluation,
  });

const toAlert = (id: string, r: AlertRecord): Alert => ({ ...r, id, upstreamKey: r.upstreamKey || null });
export const toAlertRecord = ({ id: _id, ...rest }: Alert): AlertRecord =>
  withoutEmpty({ ...rest, upstreamKey: rest.upstreamKey ?? undefined });
const newestFirst = (a: Alert, b: Alert) => b.createdAt.localeCompare(a.createdAt);

export class KvsStore implements StorePort {
  async getDependency(id: string) {
    const r = await dependencies().get(id);
    return r ? toDependency(id, r) : undefined;
  }

  async saveDependency(dep: Dependency) {
    await dependencies().set(dep.id, toDependencyRecord(dep));
  }

  async deleteDependency(id: string) {
    await dependencies().delete(id);
  }

  private async byIndex(index: keyof DependencyRecord, value: string) {
    const rows = await collect<DependencyRecord>(
      dependencies().query().index(index).where(WhereConditions.equalTo(value)) as Pageable<DependencyRecord>,
    );
    return rows.map((r) => toDependency(r.key, r.value));
  }

  listDependenciesByDownstream(key: string) {
    return this.byIndex('downstreamKey', key);
  }
  listDependenciesByScopeValue(value: string) {
    return this.byIndex('scopeValue', value);
  }
  listDependenciesByScopeType(type: Dependency['scope']['type']) {
    return this.byIndex('scopeType', type);
  }
  listDependenciesByProgram(program: string) {
    return this.byIndex('program', program);
  }

  async listAllDependencies() {
    const rows = await collect<DependencyRecord>(
      dependencies().query().index('createdAt').where(WhereConditions.greaterThan(EPOCH)) as Pageable<DependencyRecord>,
    );
    return rows.map((r) => toDependency(r.key, r.value));
  }

  async listMembers(dependencyId: string) {
    const rows = await collect<MembershipRecord>(
      memberships().query().index('dependencyId').where(WhereConditions.equalTo(dependencyId)) as Pageable<MembershipRecord>,
    );
    return rows.map((r) => r.value.upstreamKey);
  }

  async setMembers(dependencyId: string, upstreamKeys: string[]) {
    const before = new Set(await this.listMembers(dependencyId));
    const after = new Set(upstreamKeys);
    const added = [...after].filter((k) => !before.has(k));
    const removed = [...before].filter((k) => !after.has(k));
    await Promise.all([
      ...added.map((k) => memberships().set(`${dependencyId}:${k}`, { dependencyId, upstreamKey: k })),
      ...removed.map((k) => memberships().delete(`${dependencyId}:${k}`)),
    ]);
    return { added, removed };
  }

  async listDependencyIdsByMember(upstreamKey: string) {
    const rows = await collect<MembershipRecord>(
      memberships().query().index('upstreamKey').where(WhereConditions.equalTo(upstreamKey)) as Pageable<MembershipRecord>,
    );
    return [...new Set(rows.map((r) => r.value.dependencyId))];
  }

  async addAlert(alert: Alert) {
    await alerts().set(alert.id, toAlertRecord(alert));
  }

  async getAlert(id: string) {
    const r = await alerts().get(id);
    return r ? toAlert(id, r) : undefined;
  }

  async updateAlert(alert: Alert) {
    await alerts().set(alert.id, toAlertRecord(alert));
  }

  async findAlertByDedupe(dedupeKey: string, sinceIso: string) {
    const hit = await alerts()
      .query()
      .index('by-dedupe', { partition: [dedupeKey] })
      .where(WhereConditions.greaterThanEqualTo(sinceIso))
      .getOne();
    return hit ? toAlert(hit.key, hit.value) : undefined;
  }

  async listAlertsByDownstream(downstreamKey: string, limit: number) {
    const rows = await collect<AlertRecord>(
      alerts()
        .query()
        .index('by-downstream', { partition: [downstreamKey] })
        .where(WhereConditions.greaterThan(EPOCH)) as Pageable<AlertRecord>,
      500,
    );
    return rows.map((r) => toAlert(r.key, r.value)).sort(newestFirst).slice(0, limit);
  }

  async listAlertsSince(sinceIso: string, limit: number) {
    const rows = await collect<AlertRecord>(
      alerts().query().index('createdAt').where(WhereConditions.greaterThanEqualTo(sinceIso)) as Pageable<AlertRecord>,
      1000,
    );
    return rows.map((r) => toAlert(r.key, r.value)).sort(newestFirst).slice(0, limit);
  }

  async listDismissed(downstreamKey: string) {
    const rows = await collect<DismissalRecord>(
      dismissals().query().index('downstreamKey').where(WhereConditions.equalTo(downstreamKey)) as Pageable<DismissalRecord>,
    );
    return rows.map((r) => r.value.upstreamKey);
  }

  async dismiss(downstreamKey: string, upstreamKey: string) {
    await dismissals().set(`${downstreamKey}:${upstreamKey}`, { downstreamKey, upstreamKey });
  }

  async getSettings(): Promise<Settings> {
    return { ...DEFAULT_SETTINGS, ...((await kvs.get<Partial<Settings>>(SETTINGS_KEY)) ?? {}) };
  }

  async saveSettings(settings: Settings) {
    await kvs.set(SETTINGS_KEY, settings);
  }
}

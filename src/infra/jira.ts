/**
 * JiraPort over the Jira Cloud REST API (v3) via @forge/api.
 * `app` acts as the app (triggers, web trigger); `user` as the current user
 * (resolvers, Rovo actions) so permission checks are Jira's own.
 */

import api, { route, type APIResponse } from '@forge/api';
import { kvs } from '@forge/kvs';
import { adfToText, type AdfDoc } from '../domain/adf';
import { toDayOrNull } from '../domain/dates';
import type { IssueBasics } from '../domain/suggest';
import type { UpstreamIssue } from '../domain/types';
import type { JiraPort, LinkKind } from '../services/ports';

export type Actor = 'app' | 'user';

export class JiraError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
  ) {
    super(`Jira responded ${status}: ${body.slice(0, 300)}`);
  }
}

/* eslint-disable @typescript-eslint/no-explicit-any -- Jira JSON is mapped field by field below. */
type Json = any;

interface FieldIds {
  sprint?: string;
  flagged?: string;
  storyPoints: string[];
  fetchedAt: string;
}

const FIELD_CACHE_KEY = 'jira-field-ids';
const FIELD_CACHE_MS = 24 * 60 * 60 * 1000;
const BASIC_FIELDS = ['summary', 'description', 'labels', 'components', 'fixVersions', 'parent', 'project'];

function requester(actor: Actor) {
  return actor === 'app' ? api.asApp() : api.asUser();
}

async function readJson(res: APIResponse): Promise<Json> {
  if (!res.ok) throw new JiraError(res.status, await res.text());
  if (res.status === 204) return null;
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

const JSON_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' };

export class ForgeJira implements JiraPort {
  constructor(private readonly actor: Actor) {}

  private req() {
    return requester(this.actor);
  }

  /**
   * Field ids differ per site (NFR5), so they are discovered by schema type and
   * cached for a day.
   */
  async fieldIds(): Promise<FieldIds> {
    const cached = await kvs.get<FieldIds>(FIELD_CACHE_KEY);
    if (cached && Date.now() - Date.parse(cached.fetchedAt) < FIELD_CACHE_MS) return cached;
    const fields: Json[] = await readJson(await this.req().requestJira(route`/rest/api/3/field`));
    const custom = (f: Json) => String(f?.schema?.custom ?? '');
    const sprint = fields.find((f) => custom(f) === 'com.pyxis.greenhopper.jira:gh-sprint')?.id;
    const flagged = fields.find((f) => /^flagged$/i.test(f?.name ?? ''))?.id;
    const ids: FieldIds = {
      ...(sprint && { sprint: String(sprint) }),
      ...(flagged && { flagged: String(flagged) }),
      storyPoints: fields
        .filter((f) => /^story point(s| estimate)$/i.test(f?.name ?? '') || custom(f).endsWith('jsw-story-points'))
        .map((f) => String(f.id)),
      fetchedAt: new Date().toISOString(),
    };
    await kvs.set(FIELD_CACHE_KEY, ids);
    return ids;
  }

  private async search(jql: string, fields: string[], max: number): Promise<Json[]> {
    const issues: Json[] = [];
    let nextPageToken: string | undefined;
    do {
      const res = await this.req().requestJira(route`/rest/api/3/search/jql`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({
          jql,
          fields,
          maxResults: Math.min(100, max - issues.length),
          ...(nextPageToken && { nextPageToken }),
        }),
      });
      const data = await readJson(res);
      issues.push(...(data?.issues ?? []));
      nextPageToken = data?.nextPageToken ?? undefined;
    } while (nextPageToken && issues.length < max);
    return issues;
  }

  async searchUpstream(jql: string, max = 200): Promise<UpstreamIssue[]> {
    const ids = await this.fieldIds();
    const fields = [
      'summary',
      'status',
      'duedate',
      'fixVersions',
      'timeoriginalestimate',
      'assignee',
      'issuelinks',
      'updated',
      'parent',
      ...(ids.sprint ? [ids.sprint] : []),
      ...(ids.flagged ? [ids.flagged] : []),
      ...ids.storyPoints,
    ];
    return (await this.search(jql, fields, max)).map((raw) => toUpstream(raw, ids));
  }

  async searchKeys(jql: string, max = 100): Promise<string[]> {
    return (await this.search(jql, ['summary'], max)).map((i) => String(i.key));
  }

  async searchBasics(jql: string, max = 50): Promise<IssueBasics[]> {
    return (await this.search(jql, BASIC_FIELDS, max)).map(toBasics);
  }

  async getBasics(issueKey: string): Promise<IssueBasics | null> {
    const res = await this.req().requestJira(
      route`/rest/api/3/issue/${issueKey}?fields=${BASIC_FIELDS.join(',')}`,
    );
    if (res.status === 404 || res.status === 403) return null;
    return toBasics(await readJson(res));
  }

  async addComment(issueKey: string, body: AdfDoc): Promise<void> {
    await readJson(
      await this.req().requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ body }),
      }),
    );
  }

  /** Issue property `ripple` = { followed: "true" }, indexed for JQL as `rippleFollowed` (manifest). */
  async setFollowed(issueKey: string, followed: boolean): Promise<void> {
    const path = route`/rest/api/3/issue/${issueKey}/properties/ripple`;
    const res = followed
      ? await this.req().requestJira(path, {
          method: 'PUT',
          headers: JSON_HEADERS,
          body: JSON.stringify({ followed: 'true' }),
        })
      : await this.req().requestJira(path, { method: 'DELETE' });
    if (!followed && res.status === 404) return;
    await readJson(res);
  }

  /**
   * VERIFY on a dev site: the create-link API's inward/outward naming is easy to
   * get backwards. Intended result: the downstream item shows
   * "is blocked by <upstream>" and the upstream item shows "blocks <downstream>".
   */
  async createLink(downstreamKey: string, upstreamKey: string, kind: LinkKind): Promise<void> {
    const body =
      kind === 'blockedBy'
        ? { type: { name: 'Blocks' }, inwardIssue: { key: upstreamKey }, outwardIssue: { key: downstreamKey } }
        : { type: { name: 'Relates' }, inwardIssue: { key: downstreamKey }, outwardIssue: { key: upstreamKey } };
    await readJson(
      await this.req().requestJira(route`/rest/api/3/issueLink`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify(body),
      }),
    );
  }

  /** Which of these keys the current actor can browse (used with actor 'user'). */
  async visibleKeys(keys: string[]): Promise<Set<string>> {
    const unique = [...new Set(keys)].slice(0, 25);
    const results = await Promise.all(
      unique.map(async (key) => {
        const res = await this.req().requestJira(route`/rest/api/3/issue/${key}?fields=summary`);
        return res.ok ? key : null;
      }),
    );
    return new Set(results.filter((k): k is string => k !== null));
  }

  async isAdmin(): Promise<boolean> {
    const data = await readJson(
      await this.req().requestJira(route`/rest/api/3/mypermissions?permissions=ADMINISTER`),
    );
    return Boolean(data?.permissions?.ADMINISTER?.havePermission);
  }

  async issueTypes(projectKey: string): Promise<Json[]> {
    const data = await readJson(
      await this.req().requestJira(route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes`),
    );
    return data?.issueTypes ?? data?.values ?? [];
  }

  async createIssue(fields: Record<string, unknown>): Promise<string> {
    const data = await readJson(
      await this.req().requestJira(route`/rest/api/3/issue`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ fields }),
      }),
    );
    return String(data.key);
  }

  async updateFields(issueKey: string, fields: Record<string, unknown>): Promise<void> {
    await readJson(
      await this.req().requestJira(route`/rest/api/3/issue/${issueKey}`, {
        method: 'PUT',
        headers: JSON_HEADERS,
        body: JSON.stringify({ fields }),
      }),
    );
  }
}

function earliestRelease(versions: Json[] | undefined): string | null {
  const dates = (versions ?? [])
    .map((v) => toDayOrNull(v?.releaseDate))
    .filter((d): d is string => d !== null)
    .sort();
  return dates[0] ?? null;
}

function sprintEnd(sprints: Json[] | undefined): string | null {
  if (!Array.isArray(sprints)) return null;
  const active = sprints.find((s) => s?.state === 'active');
  if (active) return toDayOrNull(active.endDate);
  const future = sprints
    .filter((s) => s?.state === 'future')
    .map((s) => toDayOrNull(s.endDate))
    .filter((d): d is string => d !== null)
    .sort();
  return future[0] ?? null;
}

/**
 * On issue X, a link entry holding `inwardIssue: Y` reads "X <type.inward> Y",
 * so "X is blocked by Y" when type.inward is "is blocked by". VERIFY on a dev site.
 */
function openBlockers(links: Json[] | undefined): string[] {
  return (links ?? [])
    .filter(
      (l) =>
        String(l?.type?.inward ?? '').toLowerCase() === 'is blocked by' &&
        l?.inwardIssue?.key &&
        l.inwardIssue.fields?.status?.statusCategory?.key !== 'done',
    )
    .map((l) => String(l.inwardIssue.key));
}

export function toUpstream(raw: Json, ids: Pick<FieldIds, 'sprint' | 'flagged' | 'storyPoints'>): UpstreamIssue {
  const f = raw?.fields ?? {};
  const category = f.status?.statusCategory?.key;
  const flaggedValue = ids.flagged ? f[ids.flagged] : null;
  return {
    key: String(raw.key),
    summary: String(f.summary ?? ''),
    statusName: String(f.status?.name ?? ''),
    statusCategory: category === 'done' || category === 'indeterminate' ? category : 'new',
    dueDate: toDayOrNull(f.duedate),
    sprintEndDate: ids.sprint ? sprintEnd(f[ids.sprint]) : null,
    fixVersionReleaseDate: earliestRelease(f.fixVersions),
    hasEstimate: f.timeoriginalestimate != null || ids.storyPoints.some((id) => f[id] != null),
    assigneeAccountId: f.assignee?.accountId ?? null,
    flagged: Array.isArray(flaggedValue) ? flaggedValue.length > 0 : Boolean(flaggedValue),
    openBlockerKeys: openBlockers(f.issuelinks),
    updated: String(f.updated ?? new Date(0).toISOString()),
    parentKey: f.parent?.key ?? null,
  };
}

export function toBasics(raw: Json): IssueBasics {
  const f = raw?.fields ?? {};
  return {
    key: String(raw.key),
    projectKey: String(f.project?.key ?? String(raw.key).split('-')[0]),
    summary: String(f.summary ?? ''),
    description: adfToText(f.description).trim(),
    labels: Array.isArray(f.labels) ? f.labels.map(String) : [],
    components: Array.isArray(f.components) ? f.components.map((c: Json) => String(c?.name ?? '')) : [],
    fixVersions: Array.isArray(f.fixVersions) ? f.fixVersions.map((v: Json) => String(v?.name ?? '')) : [],
    parentKey: f.parent?.key ?? null,
  };
}

/**
 * Forge `trigger` for avi:jira:created:issue, avi:jira:updated:issue and
 * avi:jira:commented:issue. Fires for every issue on the site, so the common
 * path (an issue nobody follows) must stay cheap: a couple of index lookups.
 */

import { adfToText } from '../domain/adf';
import { appServices } from '../infra/runtime';
import { handleIssueEvent, type IssueEventKind } from '../services/events';

/* eslint-disable @typescript-eslint/no-explicit-any -- event payloads are loosely typed. */
type JiraEvent = any;

const PARENT_FIELDS = new Set(['parent', 'issueparentassociation', 'epic link']);

function kindOf(eventType: string): IssueEventKind | null {
  if (eventType === 'avi:jira:commented:issue') return 'commented';
  if (eventType === 'avi:jira:created:issue') return 'created';
  if (eventType === 'avi:jira:updated:issue') return 'updated';
  return null;
}

export async function issueEventHandler(event: JiraEvent): Promise<void> {
  if (event?.selfGenerated) return;
  const kind = kindOf(String(event?.eventType ?? ''));
  const issueKey: string | undefined = event?.issue?.key;
  if (!kind || !issueKey) return;

  const s = appServices();
  const items: JiraEvent[] = event?.changelog?.items ?? [];
  const changedFields = items.map((i) => String(i?.field ?? i?.fieldId ?? '').toLowerCase());

  // The parent matters for new or re-parented items (adoption into an epic
  // scope). Existing members are found through the membership index.
  let parentKey: string | null = event?.issue?.fields?.parent?.key ?? null;
  if (!parentKey && (kind === 'created' || changedFields.some((f) => PARENT_FIELDS.has(f)))) {
    parentKey = (await s.jira.getBasics(issueKey))?.parentKey ?? null;
  }

  let changedText = '';
  if (kind === 'commented') {
    changedText = adfToText(event?.comment?.body);
  } else {
    const settings = await s.store.getSettings();
    const textFields = new Set(['description', settings.acceptanceCriteriaFieldId?.toLowerCase()].filter(Boolean));
    changedText = items
      .filter((i) => textFields.has(String(i?.field ?? '').toLowerCase()) || textFields.has(String(i?.fieldId ?? '').toLowerCase()))
      .map((i) => String(i?.toString ?? ''))
      .join('\n');
  }

  const result = await handleIssueEvent(s, {
    kind,
    issueKey,
    parentKey,
    ...(event?.atlassianId ? { actorAccountId: String(event.atlassianId) } : {}),
    changedFields,
    changedText,
  });
  if (result.dependencies > 0) s.log('Issue event handled', { issueKey, kind, ...result });
}

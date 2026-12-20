/**
 * Parses what the Jira Automation rule sends to the verdict web trigger
 * (docs/architecture.md §6). The body comes from an LLM via {{agentResponse}},
 * so it is parsed defensively and never trusted beyond its shape.
 */

import { ISSUE_KEY } from './scope';

export type VerdictImpact = 'high' | 'medium' | 'none';

export interface Verdict {
  downstreamKey: string;
  impact: VerdictImpact;
  reason: string;
  quote: string;
}

export interface VerdictPayload {
  issueKey: string;
  verdicts: Verdict[];
}

export type ParseResult = { ok: true; value: VerdictPayload } | { ok: false; error: string };

const MAX_TEXT = 300;
const MAX_VERDICTS = 50;

const clamp = (s: string, max = MAX_TEXT) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/** Shown in the rule's audit log, so it says what to fix. */
export const EMPTY_BODY =
  'Body is empty. In this "Send web request" step, set "Web request body" to "Custom data" and enter {{agentResponse}}. If it already is, the "Use Rovo agent" step returned no text: add a Log action with {{agentResponse}} after it to check.';

const MAX_DEPENDENTS = 25;
const MAX_NEED = 400;

export interface DependentNeed {
  downstreamKey: string;
  needBy: string;
  need: string;
}

/**
 * The dependents list the rule fetches and puts into the agent's prompt
 * (docs/architecture.md §6.1). An agent started by Automation can't reliably run
 * its actions (ROVO-1148), so it judges from the prompt alone.
 */
export function describeDependents(rows: DependentNeed[]): string {
  if (rows.length === 0) return 'None: nothing depends on this work item. Reply with an empty verdicts list.';
  return rows
    .slice(0, MAX_DEPENDENTS)
    .map((r) => {
      const need = clamp(r.need.replace(/\s+/g, ' ').trim(), MAX_NEED) || '(no need stated)';
      return `- ${r.downstreamKey} needs${r.needBy ? ` by ${r.needBy}` : ''}: ${need}`;
    })
    .join('\n');
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Pulls the first JSON object out of free text, tolerating ```json fences and chatter. */
export function extractJsonObject(text: string): unknown {
  const unfenced = text.replace(/```(?:json)?/gi, '');
  const start = unfenced.indexOf('{');
  const end = unfenced.lastIndexOf('}');
  if (start === -1 || end <= start) return undefined;
  try {
    return JSON.parse(unfenced.slice(start, end + 1));
  } catch {
    return undefined;
  }
}

function normalizeVerdict(value: unknown): Verdict | null {
  const v = asRecord(value);
  if (!v) return null;
  const downstreamKey = typeof v.downstreamKey === 'string' ? v.downstreamKey.trim().toUpperCase() : '';
  const impact = typeof v.impact === 'string' ? v.impact.trim().toLowerCase() : '';
  if (!ISSUE_KEY.test(downstreamKey)) return null;
  if (impact !== 'high' && impact !== 'medium' && impact !== 'none') return null;
  return {
    downstreamKey,
    impact,
    reason: clamp(typeof v.reason === 'string' ? v.reason.trim() : ''),
    quote: clamp(typeof v.quote === 'string' ? v.quote.trim() : ''),
  };
}

/**
 * Accepts either the verdict object itself, or a wrapper whose `agentResponse`
 * is the verdict as an object or as a JSON string.
 */
export function parseVerdictPayload(body: string): ParseResult {
  if (!body.trim()) return { ok: false, error: EMPTY_BODY };
  let outer: unknown;
  try {
    outer = JSON.parse(body);
  } catch {
    outer = extractJsonObject(body);
  }
  const wrapper = asRecord(outer);
  if (!wrapper) return { ok: false, error: 'Body is not a JSON object' };

  let inner: Record<string, unknown> | null = wrapper;
  if (!Array.isArray(wrapper.verdicts) && wrapper.agentResponse !== undefined) {
    const response = wrapper.agentResponse;
    inner = asRecord(typeof response === 'string' ? extractJsonObject(response) : response);
    if (!inner) return { ok: false, error: 'agentResponse holds no JSON object' };
  }

  const rawKey = inner.issueKey ?? wrapper.issueKey;
  const issueKey = typeof rawKey === 'string' ? rawKey.trim().toUpperCase() : '';
  if (!ISSUE_KEY.test(issueKey)) return { ok: false, error: 'Missing or invalid issueKey' };
  if (!Array.isArray(inner.verdicts)) return { ok: false, error: 'Missing verdicts array' };

  const verdicts = inner.verdicts
    .slice(0, MAX_VERDICTS)
    .map(normalizeVerdict)
    .filter((v): v is Verdict => v !== null);

  return { ok: true, value: { issueKey, verdicts } };
}

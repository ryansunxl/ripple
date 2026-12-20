/**
 * POST: receives AI verdicts from the Jira Automation rule's "Send web request"
 * step (docs/architecture.md §6.2). Forge does not authenticate web trigger
 * URLs, so every request must carry the shared secret header.
 *
 * GET ?context=<issueKey>: the rule's first step. Returns the downstream work that
 * depends on the changed item, for the agent's prompt (§6.1): an agent started by
 * Automation can't reliably run its own actions (ROVO-1148). Needs the same secret header.
 *
 * GET ?download=<token>: serves the filled-in rule file an admin prepared on the
 * admin page (§8). The token is short-lived and only the admin resolver issues it.
 */

import type { WebTriggerRequest, WebTriggerResponse } from '@forge/api';
import { ISSUE_KEY } from '../domain/scope';
import { describeDependents, parseVerdictPayload } from '../domain/verdict';
import { appServices, getRuleDownload, getVerdictSecret, safeEqual } from '../infra/runtime';
import { getDependents } from '../services/dependencies';
import { applyVerdicts } from '../services/verdicts';
import { RULE_FILE_NAME } from '../shared/ruleTemplate';

export const SECRET_HEADER = 'x-ripple-secret';

function json(statusCode: number, body: unknown): WebTriggerResponse {
  return {
    statusCode,
    headers: { 'Content-Type': ['application/json'] },
    body: JSON.stringify(body),
  };
}

function header(request: WebTriggerRequest, name: string): string | undefined {
  const entry = Object.entries(request.headers ?? {}).find(([k]) => k.toLowerCase() === name);
  const value = entry?.[1];
  return Array.isArray(value) ? value[0] : value;
}

async function ruleDownload(request: WebTriggerRequest): Promise<WebTriggerResponse> {
  const token = request.queryParameters?.download?.[0] ?? '';
  const file = await getRuleDownload(token, Date.now());
  if (!file) {
    return {
      statusCode: 404,
      headers: { 'Content-Type': ['text/plain; charset=utf-8'] },
      body: 'This download link has expired. Go back to the Ripple admin page and click "Download rule" again.',
    };
  }
  return {
    statusCode: 200,
    headers: {
      'Content-Type': ['application/json'],
      'Content-Disposition': [`attachment; filename="${RULE_FILE_NAME}"`],
      'Cache-Control': ['no-store'],
    },
    body: file,
  };
}

/** Unfiltered by user: it goes only to the rule (behind the secret), which needs it to judge impact. */
async function ruleContext(request: WebTriggerRequest): Promise<WebTriggerResponse> {
  const issueKey = (request.queryParameters?.context?.[0] ?? '').trim().toUpperCase();
  if (!ISSUE_KEY.test(issueKey)) return json(400, { error: 'context must be a work item key, like FUL-14.' });
  const s = appServices();
  const rows = await getDependents(s, issueKey);
  s.log('Rule context served', { issueKey, dependents: rows.length });
  return json(200, { issueKey, dependents: describeDependents(rows) });
}

export async function verdictWebtrigger(request: WebTriggerRequest): Promise<WebTriggerResponse> {
  if (request.method === 'GET' && request.queryParameters?.download) return ruleDownload(request);
  const isContext = request.method === 'GET' && request.queryParameters?.context !== undefined;
  if (request.method !== 'POST' && !isContext) return json(405, { error: 'Use POST.' });

  const secret = await getVerdictSecret();
  const provided = header(request, SECRET_HEADER);
  if (!secret || !provided || !safeEqual(provided, secret)) {
    // Logged so a misconfigured Automation rule shows up in `forge logs`, not only in the rule's audit log.
    console.warn(`[ripple] Verdict rejected: ${provided ? 'wrong' : 'missing'} ${SECRET_HEADER} header`);
    return json(401, { error: `Missing or wrong ${SECRET_HEADER} header.` });
  }
  if (isContext) return ruleContext(request);

  const parsed = parseVerdictPayload(request.body ?? '');
  if (!parsed.ok) {
    // Content type and length tell an empty "custom data" body apart from a step set to send no body.
    console.warn(
      `[ripple] Verdict rejected: ${parsed.error}`,
      JSON.stringify({
        bodyStart: (request.body ?? '').slice(0, 200),
        contentType: header(request, 'content-type') ?? null,
        contentLength: header(request, 'content-length') ?? null,
      }),
    );
    return json(400, { error: parsed.error });
  }

  const s = appServices();
  const result = await applyVerdicts(s, parsed.value);
  s.log('Verdicts applied', { issueKey: parsed.value.issueKey, ...result });
  return json(200, result);
}

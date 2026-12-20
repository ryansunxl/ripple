/**
 * UI resolvers for the issue panel and the admin page. Every resolver returns
 * { ok: true, data } or { ok: false, error } so the UI can show user-facing
 * errors without throwing.
 */

import Resolver from '@forge/resolver';
import { describeScope } from '../domain/scope';
import { DEFAULT_SETTINGS, type CommentDetail, type Dependency, type ScopeType, type Settings } from '../domain/types';
import {
  appIdentity,
  appServices,
  getOrCreateVerdictSecret,
  RULE_DOWNLOAD_MINUTES,
  rotateVerdictSecret,
  saveRuleDownload,
  userJira,
  verdictUrl,
} from '../infra/runtime';
import { reevaluate } from '../services/engine';
import {
  confirmRelated,
  findRelated,
  followWork,
  getDependents,
  unfollow,
  UserError,
} from '../services/dependencies';
import {
  AGENT_KEY,
  AGENT_NAME,
  AGENT_RULE_PROMPT,
  CONTEXT_QUERY,
  FOLLOWED_JQL,
  GLOBAL_AUTOMATION_PATH,
  RULE_AGENT_NAME,
  RULE_NAME,
  ruleSteps,
} from '../shared/rule';
import { fillRuleTemplate } from '../shared/ruleTemplate';
import { RULE_TEMPLATE } from '../shared/ruleTemplateData';
import { loadSampleProgram } from './sample';
import { SECRET_HEADER } from './webtrigger';

/* eslint-disable @typescript-eslint/no-explicit-any -- resolver requests are loosely typed. */
type Req = { payload: any; context: any };
type Result<T> = { ok: true; data: T } | { ok: false; error: string };

const resolver = new Resolver();

function define<T>(name: string, fn: (req: Req) => Promise<T>) {
  resolver.define(name, async (req: Req): Promise<Result<T>> => {
    try {
      return { ok: true, data: await fn(req) };
    } catch (error) {
      if (error instanceof UserError) return { ok: false, error: error.message };
      console.error(`[ripple] resolver ${name} failed`, error);
      return { ok: false, error: 'Something went wrong. Try again, or check the app logs.' };
    }
  });
}

const issueKeyOf = (req: Req): string => {
  const key = req.context?.extension?.issue?.key;
  if (!key) throw new UserError('Open this from a Jira work item.');
  return String(key);
};
const accountIdOf = (req: Req): string => {
  const id = req.context?.accountId;
  if (!id) throw new UserError('You need to be signed in.');
  return String(id);
};

async function requireAdmin() {
  if (!(await userJira().isAdmin())) throw new UserError('Only Jira admins can change Ripple settings.');
}

const RESTRICTED = 'Restricted: you can\'t view the upstream work item.';

/** Everything the issue panel shows, with upstream details redacted for viewers who can't browse them (NFR1). */
define('getPanel', async (req) => {
  const s = appServices();
  const issueKey = issueKeyOf(req);
  const accountId = accountIdOf(req);
  const [deps, alerts, dependents, settings] = await Promise.all([
    s.store.listDependenciesByDownstream(issueKey),
    s.store.listAlertsByDownstream(issueKey, 20),
    getDependents(s, issueKey),
    s.store.getSettings(),
  ]);

  const keysToCheck = [
    ...deps.filter((d) => d.scope.type !== 'jql').map((d) => d.scope.value),
    ...alerts.map((a) => a.upstreamKey).filter((k): k is string => k !== null),
    ...dependents.map((d) => d.downstreamKey),
  ];
  const visible = await userJira().visibleKeys(keysToCheck);

  return {
    issueKey,
    accountId,
    aiConnected: Boolean(settings.aiConnectedAt),
    agent: { key: AGENT_KEY, name: AGENT_NAME },
    dependencies: deps.map((d: Dependency) => {
      const canSee = d.scope.type === 'jql' || visible.has(d.scope.value);
      return {
        id: d.id,
        mine: d.ownerAccountId === accountId,
        scopeLabel: canSee ? describeScope(d.scope) : 'Restricted upstream work',
        needBy: d.needBy,
        need: d.need,
        program: d.program ?? null,
        evaluation: canSee ? (d.evaluation ?? null) : d.evaluation ? { status: d.evaluation.status } : null,
      };
    }),
    alerts: alerts.map((a) =>
      a.upstreamKey && !visible.has(a.upstreamKey)
        ? { id: a.id, type: a.type, createdAt: a.createdAt, summary: RESTRICTED, upstreamKey: null, feedback: a.feedback ?? null }
        : {
            id: a.id,
            type: a.type,
            createdAt: a.createdAt,
            summary: a.summary,
            reason: a.reason ?? null,
            quote: a.quote ?? null,
            impact: a.impact ?? null,
            upstreamKey: a.upstreamKey,
            feedback: a.feedback ?? null,
          },
    ),
    dependents: dependents.filter((d) => visible.has(d.downstreamKey)),
    restrictedDependents: dependents.filter((d) => !visible.has(d.downstreamKey)).length,
  };
});

define('follow', async (req) => {
  const p = req.payload ?? {};
  return followWork(appServices(), userJira(), {
    ownerAccountId: accountIdOf(req),
    downstreamKey: issueKeyOf(req),
    scope: { type: String(p.scopeType ?? 'epic') as ScopeType, value: String(p.scopeValue ?? '') },
    needBy: String(p.needBy ?? ''),
    need: String(p.need ?? ''),
    ...(p.program ? { program: String(p.program) } : {}),
  });
});

define('unfollow', async (req) => {
  await unfollow(appServices(), String(req.payload?.id ?? ''), accountIdOf(req));
  return true;
});

define('refresh', async (req) => {
  const s = appServices();
  const dep = await s.store.getDependency(String(req.payload?.id ?? ''));
  if (!dep) throw new UserError('That dependency no longer exists.');
  return (await reevaluate(s, dep)).evaluation ?? null;
});

define('suggest', async (req) => {
  const projectKeys = String(req.payload?.projectKeys ?? '')
    .split(/[\s,]+/)
    .map((p) => p.toUpperCase())
    .filter(Boolean);
  return findRelated(appServices(), userJira(), issueKeyOf(req), projectKeys);
});

define('confirmSuggestion', async (req) => {
  const p = req.payload ?? {};
  return confirmRelated(appServices(), userJira(), {
    ownerAccountId: accountIdOf(req),
    downstreamKey: issueKeyOf(req),
    upstreamKey: String(p.upstreamKey ?? '').toUpperCase(),
    kind: p.kind === 'blockedBy' ? 'blockedBy' : 'relates',
    needBy: String(p.needBy ?? ''),
    need: String(p.need ?? ''),
  });
});

define('dismissSuggestion', async (req) => {
  await appServices().store.dismiss(issueKeyOf(req), String(req.payload?.upstreamKey ?? '').toUpperCase());
  return true;
});

define('feedback', async (req) => {
  const s = appServices();
  const alert = await s.store.getAlert(String(req.payload?.alertId ?? ''));
  if (!alert) throw new UserError('That alert no longer exists.');
  const value = req.payload?.value === 'down' ? 'down' : 'up';
  await s.store.updateAlert({ ...alert, feedback: value });
  return value;
});

// ---- Admin page ----

define('getAdmin', async () => {
  await requireAdmin();
  const s = appServices();
  const [settings, url, secret, deps] = await Promise.all([
    s.store.getSettings(),
    verdictUrl(),
    getOrCreateVerdictSecret(),
    s.store.listAllDependencies(),
  ]);
  return {
    settings,
    dependencyCount: deps.length,
    ai: {
      connectedAt: settings.aiConnectedAt ?? null,
      url,
      contextUrl: `${url}${CONTEXT_QUERY}`,
      secretHeader: SECRET_HEADER,
      secret,
      followedJql: FOLLOWED_JQL,
      prompt: AGENT_RULE_PROMPT,
      steps: ruleSteps(url, SECRET_HEADER),
      ruleFileReady: RULE_TEMPLATE !== null,
      ruleName: RULE_NAME,
      ruleAgentName: RULE_AGENT_NAME,
      automationPath: GLOBAL_AUTOMATION_PATH,
    },
  };
});

/** The site id from the resolver context: `cloudId`, or parsed from `installContext` (ari:cloud:jira::site/<id>). */
const cloudIdOf = (req: Req): string => {
  const direct = req.context?.cloudId;
  if (direct) return String(direct);
  const fromAri = /site\/([0-9a-f-]+)/.exec(String(req.context?.installContext ?? ''))?.[1];
  if (!fromAri) throw new UserError("Couldn't tell which site this is. Use the manual steps instead.");
  return fromAri;
};

/** Fills the rule template with this site's values and returns a short-lived download link (§8). */
define('prepareRuleDownload', async (req) => {
  await requireAdmin();
  if (RULE_TEMPLATE === null) throw new UserError('The rule file isn\'t available yet. Use the manual steps instead.');
  const [url, secret] = await Promise.all([verdictUrl(), getOrCreateVerdictSecret()]);
  const json = fillRuleTemplate(RULE_TEMPLATE, {
    webtriggerUrl: url,
    secret,
    cloudId: cloudIdOf(req),
    siteUrl: String(req.context?.siteUrl ?? '').replace(/\/+$/, ''),
    // The rule's author becomes the admin who downloads it, not whoever captured the template.
    authorAccountId: accountIdOf(req),
    ...appIdentity(),
  });
  const token = await saveRuleDownload(json, Date.now());
  const link = new URL(url);
  link.searchParams.set('download', token);
  return { url: link.toString(), expiresInMinutes: RULE_DOWNLOAD_MINUTES };
});

const intIn = (v: unknown, min: number, max: number, fallback: number) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
};

define('saveSettings', async (req) => {
  await requireAdmin();
  const s = appServices();
  const current = await s.store.getSettings();
  const p = req.payload ?? {};
  const acField = String(p.acceptanceCriteriaFieldId ?? '').trim();
  const next: Settings = {
    ...current,
    slackWarnDays: intIn(p.slackWarnDays, 0, 90, DEFAULT_SETTINGS.slackWarnDays),
    staleDays: intIn(p.staleDays, 1, 90, DEFAULT_SETTINGS.staleDays),
    notScheduledDays: intIn(p.notScheduledDays, 1, 180, DEFAULT_SETTINGS.notScheduledDays),
    commentDetail: (p.commentDetail === 'full' ? 'full' : 'minimal') as CommentDetail,
  };
  if (acField) next.acceptanceCriteriaFieldId = acField;
  else delete next.acceptanceCriteriaFieldId;
  await s.store.saveSettings(next);
  return next;
});

/** Rotating breaks the existing rule (its header is now wrong), so the site goes back to keyword matching until a verdict arrives again. */
define('rotateSecret', async () => {
  await requireAdmin();
  const s = appServices();
  const secret = await rotateVerdictSecret();
  const { aiConnectedAt: _ignored, ...rest } = await s.store.getSettings();
  await s.store.saveSettings(rest);
  return secret;
});

define('resetAiConnection', async () => {
  await requireAdmin();
  const s = appServices();
  const { aiConnectedAt: _ignored, ...rest } = await s.store.getSettings();
  await s.store.saveSettings(rest);
  return true;
});

define('loadSample', async (req) => {
  await requireAdmin();
  return loadSampleProgram(appServices(), userJira(), {
    ownerAccountId: accountIdOf(req),
    downstreamProjectKey: String(req.payload?.downstreamProjectKey ?? ''),
    upstreamProjectKey: String(req.payload?.upstreamProjectKey ?? ''),
  });
});

export const handler = resolver.getDefinitions();

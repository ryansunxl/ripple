import { describe, expect, it } from 'vitest';
import { fillRuleTemplate, scrubRuleExport, type RuleValues } from '../ruleTemplate';
import { RULE_TEMPLATE } from '../ruleTemplateData';

const APP = '15c91ee2-dc4d-4111-96a3-57aeb96ed0b6';

const DEV: RuleValues = {
  webtriggerUrl: 'https://aaaa1111.hello.atlassian-dev.net/x1/devTrigger',
  secret: 'a'.repeat(48),
  cloudId: '11111111-2222-3333-4444-555555555555',
  siteUrl: 'https://dev-site.atlassian.net',
  appId: APP,
  environmentId: '99999999-8888-7777-6666-000000000000',
  installationId: 'abcdef01-2345-6789-abcd-ef0123456789',
  authorAccountId: '557058:11111111-2222-3333-4444-555555555555',
};

const JUDGE: RuleValues = {
  webtriggerUrl: 'https://bbbb2222.hello.atlassian-dev.net/x1/judgeTrigger',
  secret: 'b'.repeat(48),
  cloudId: 'cccccccc-2222-3333-4444-555555555555',
  siteUrl: 'https://judge.atlassian.net',
  appId: APP,
  environmentId: 'eeeeeeee-8888-7777-6666-000000000000',
  installationId: 'ffffffff-2345-6789-abcd-ef0123456789',
  authorAccountId: '557058:99999999-2222-3333-4444-555555555555',
};

/** A made-up export: the shape doesn't matter, because replacement works on the text. */
const devExport = JSON.stringify({
  rules: [
    {
      name: 'Ripple: AI impact detection',
      ruleScope: { resources: [`ari:cloud:jira:${DEV.cloudId}:project/*`] },
      components: [
        { type: 'jira.issue.event.trigger:commented' },
        { type: 'jira.jql.condition', value: 'rippleFollowed = "true"' },
        {
          type: 'jira.issue.outgoing.webhook',
          value: { url: `${DEV.webtriggerUrl}?context={{issue.key}}`, method: 'GET', headers: [{ name: 'x-ripple-secret', value: DEV.secret }] },
        },
        {
          type: 'rovo.agent',
          value: { agent: `ari:cloud:ecosystem::extension/${DEV.appId}/${DEV.environmentId}/static/ripple-agent`, prompt: 'Issue: {{issue.key}}\nComment: {{comment.body}}' },
        },
        {
          type: 'jira.issue.outgoing.webhook',
          value: {
            url: DEV.webtriggerUrl,
            headers: [{ name: 'x-ripple-secret', value: DEV.secret }],
            customBody: '{{agentResponse}}',
            link: `${DEV.siteUrl}/browse/{{issue.key}}`,
          },
        },
      ],
    },
  ],
});

describe('scrubRuleExport + fillRuleTemplate', () => {
  it('moves a rule from the dev site to another site', () => {
    const { template, counts, warnings } = scrubRuleExport(devExport, DEV);
    expect(counts).toMatchObject({ webtriggerUrl: 2, secret: 2, cloudId: 1, siteUrl: 1, appId: 1, environmentId: 1 });
    expect(warnings).toEqual([]);
    for (const value of Object.values(DEV).filter((v) => v !== APP)) expect(template).not.toContain(value);

    const filled = fillRuleTemplate(template, JUDGE);
    const parsed = JSON.parse(filled);
    const [, , context, agent, webhook] = parsed.rules[0].components;
    expect(context.value.url).toBe(`${JUDGE.webtriggerUrl}?context={{issue.key}}`);
    expect(context.value.headers[0].value).toBe(JUDGE.secret);
    expect(webhook.value.url).toBe(JUDGE.webtriggerUrl);
    expect(webhook.value.headers[0].value).toBe(JUDGE.secret);
    expect(webhook.value.link).toBe('https://judge.atlassian.net/browse/{{issue.key}}');
    expect(agent.value.agent).toContain(`${APP}/${JUDGE.environmentId}/`);
    expect(parsed.rules[0].ruleScope.resources[0]).toContain(JUDGE.cloudId);
    // Automation smart values survive untouched.
    expect(webhook.value.customBody).toBe('{{agentResponse}}');
    expect(agent.value.prompt).toContain('{{issue.key}}');
    expect(agent.value.prompt).toContain('{{comment.body}}');
    expect(filled).not.toMatch(/__[A-Z_]+__/);
  });

  it('refuses an export that was not built with this site\'s URL and secret', () => {
    expect(() => scrubRuleExport(devExport, { ...DEV, secret: 'c'.repeat(48) })).toThrow(/secret/);
    expect(() => scrubRuleExport('not json', DEV)).toThrow();
  });

  it('warns about account ids and site hosts left in the export', () => {
    const withAuthor = devExport.replace('"rules"', '"authorAccountId":"557058:f58131cb-b67d-43c7-b30d-6b58d40bd077","rules"');
    const { siteUrl: _skip, ...noSite } = DEV;
    const { warnings } = scrubRuleExport(withAuthor, noSite);
    expect(warnings.join('\n')).toMatch(/account ids/);
    expect(warnings.join('\n')).toMatch(/dev-site\.atlassian\.net/);
  });

  it('refuses to fill a placeholder it has no value for', () => {
    const { template } = scrubRuleExport(devExport, DEV);
    expect(() => fillRuleTemplate(template, { ...JUDGE, siteUrl: '' })).toThrow(/__SITE_URL__/);
  });

  it('escapes values for JSON', () => {
    const filled = fillRuleTemplate('{"url":"__RIPPLE_URL__","s":"__RIPPLE_SECRET__"}', { ...JUDGE, webtriggerUrl: 'https://x/"q"' });
    expect(JSON.parse(filled).url).toBe('https://x/"q"');
  });
});

describe('captured template (src/shared/ruleTemplateData.ts)', () => {
  it.runIf(RULE_TEMPLATE !== null)('holds placeholders, not a real URL or secret', () => {
    const t = RULE_TEMPLATE as string;
    expect(t).toContain('__RIPPLE_URL__');
    expect(t).toContain('__RIPPLE_SECRET__');
    expect(t).not.toMatch(/\b[0-9a-f]{48}\b/);
    expect(t).not.toMatch(/https:\/\/[^"]+\/x1\//);
    expect(t).not.toMatch(/webtrigger\.atlassian\.app/);
    expect(t).not.toMatch(/"authorAccountId":\s*"(?!__AUTHOR_ACCOUNT_ID__)/);
    expect(() => fillRuleTemplate(t, JUDGE)).not.toThrow();
  });

  it.runIf(RULE_TEMPLATE !== null)('was captured from the current rule: fetch dependents, then the agent (ROVO-1148)', () => {
    const t = RULE_TEMPLATE as string;
    expect(t).toContain('__RIPPLE_URL__?context=');
    expect(t).toContain('webResponse.body.dependents');
    expect(t).not.toContain('Get downstream dependents');
    expect(t).toContain('"name": "Ripple: AI impact detection"');
    expect(t).toContain('"customBody": "{{agentResponse}}"');
  });
});

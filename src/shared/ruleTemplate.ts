/**
 * The importable Jira Automation rule file (docs/architecture.md §6.1).
 *
 * The template is a real rule export from a dev site, captured once with
 * `npm run rule:template` (scripts/make-rule-template.mts). Site-specific
 * values are swapped for placeholders, and filled back in with the installing
 * site's values when an admin downloads the file. Placeholder replacement
 * works on the raw text, so it doesn't depend on Jira's export format.
 *
 * No imports: the capture script loads this file with Node's type stripping.
 */

export const RULE_FILE_NAME = 'ripple-automation-rule.json';

export interface RuleValues {
  webtriggerUrl: string;
  secret: string;
  cloudId: string;
  siteUrl: string;
  appId: string;
  environmentId: string;
  installationId: string;
  /** The rule's author: the admin who downloads the file. */
  authorAccountId: string;
}

/** Longest values first when scrubbing, so a URL is replaced before an id inside it. */
export const PLACEHOLDERS: Record<keyof RuleValues, string> = {
  webtriggerUrl: '__RIPPLE_URL__',
  secret: '__RIPPLE_SECRET__',
  siteUrl: '__SITE_URL__',
  cloudId: '__CLOUD_ID__',
  appId: '__APP_ID__',
  environmentId: '__ENVIRONMENT_ID__',
  installationId: '__INSTALLATION_ID__',
  authorAccountId: '__AUTHOR_ACCOUNT_ID__',
};

/** Values every template must contain, or the downloaded rule can't reach Ripple. */
export const REQUIRED: (keyof RuleValues)[] = ['webtriggerUrl', 'secret'];

const ANY_PLACEHOLDER = /__(?:RIPPLE_URL|RIPPLE_SECRET|SITE_URL|CLOUD_ID|APP_ID|ENVIRONMENT_ID|INSTALLATION_ID|AUTHOR_ACCOUNT_ID)__/;

/** Escapes a value for use inside a JSON string literal. */
const jsonInner = (value: string) => JSON.stringify(value).slice(1, -1);

/** Fills a template with the installing site's values. Throws if the result is incomplete or isn't JSON. */
export function fillRuleTemplate(template: string, values: RuleValues): string {
  let text = template;
  for (const name of Object.keys(PLACEHOLDERS) as (keyof RuleValues)[]) {
    if (!text.includes(PLACEHOLDERS[name])) continue;
    if (!values[name]) throw new Error(`No value for ${PLACEHOLDERS[name]}`);
    text = text.split(PLACEHOLDERS[name]).join(jsonInner(values[name]));
  }
  const left = ANY_PLACEHOLDER.exec(text);
  if (left) throw new Error(`Rule template still holds ${left[0]}`);
  return `${JSON.stringify(JSON.parse(text), null, 2)}\n`;
}

export interface ScrubResult {
  template: string;
  /** How many times each value was found and replaced. */
  counts: Partial<Record<keyof RuleValues, number>>;
  /** Things a person should check before committing the template. */
  warnings: string[];
}

/**
 * Turns a rule export from Jira into a template: every occurrence of a known
 * site-specific value becomes its placeholder. Throws if the export isn't JSON
 * or lacks a required value (it then wasn't built with this site's URL and secret).
 */
export function scrubRuleExport(exportText: string, values: Partial<RuleValues>): ScrubResult {
  JSON.parse(exportText);
  let text = exportText;
  const counts: ScrubResult['counts'] = {};
  const names = (Object.keys(PLACEHOLDERS) as (keyof RuleValues)[])
    .filter((n) => values[n])
    .sort((a, b) => (values[b] as string).length - (values[a] as string).length);
  for (const name of names) {
    const needle = jsonInner(values[name] as string);
    const parts = text.split(needle);
    counts[name] = parts.length - 1;
    text = parts.join(PLACEHOLDERS[name]);
  }
  for (const name of REQUIRED) {
    if (!counts[name]) throw new Error(`The export doesn't contain the ${name} you gave. Build the rule with the values on the Ripple admin page.`);
  }

  const warnings: string[] = [];
  const accountIds = new Set(text.match(/\b(?:\d{6}:[0-9a-f-]{36}|[0-9a-f]{24})\b/g) ?? []);
  if (accountIds.size > 0) {
    warnings.push(
      `Found ${accountIds.size} value(s) that look like account ids (${[...accountIds].slice(0, 3).join(', ')}). They won't exist on other sites: check that an import still works, or remove them.`,
    );
  }
  const hosts = new Set(text.match(/[a-z0-9-]+\.atlassian\.net/g) ?? []);
  if (hosts.size > 0) warnings.push(`Found site host(s) ${[...hosts].join(', ')}. Pass --site-url to replace them.`);
  return { template: text, counts, warnings };
}

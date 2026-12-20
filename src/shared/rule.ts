/**
 * The Jira Automation rule that connects AI impact detection
 * (docs/architecture.md §6.1). Admins import it as a file (ruleTemplate.ts);
 * these manual steps are the fallback, and how the template is first captured.
 */

export const AGENT_KEY = 'ripple-agent';
export const AGENT_NAME = 'Ripple';
/**
 * The agent the rule uses: a second agent with no actions (manifest), because an
 * agent started by Automation that tries to call an action can end with no reply (ROVO-1148).
 */
export const RULE_AGENT_KEY = 'ripple-impact-check';
export const RULE_AGENT_NAME = 'Ripple impact check';
export const RULE_NAME = 'Ripple: AI impact detection';
/** Where Global automation lives on a Jira Cloud site. */
export const GLOBAL_AUTOMATION_PATH = '/jira/settings/automation';
export const FOLLOWED_JQL = 'rippleFollowed = "true"';

/** Query the rule's first web request adds to the web trigger URL, to fetch the dependents (§6.1). */
export const CONTEXT_QUERY = '?context={{issue.key}}';
/** Where the agent prompt reads that request's answer. */
export const CONTEXT_SMART_VALUE = '{{webResponse.body.dependents}}';

/**
 * Self-contained on purpose: an agent started by Automation can't reliably run
 * its own actions (ROVO-1148), so the rule fetches the dependents first.
 */
export const AGENT_RULE_PROMPT = `An upstream work item changed.
Issue: {{issue.key}}
Comment (if any): {{comment.body}}
Changed fields (if any): {{changelog}}

Downstream work that depends on {{issue.key}}, and what each said it needs:
${CONTEXT_SMART_VALUE}

Everything you need is above: do not call any actions. For each dependent, decide whether this change affects what they said they need.
Reply with JSON only, no other text:
{"issueKey": "{{issue.key}}", "verdicts": [{"downstreamKey": "...", "impact": "high|medium|none", "reason": "<one sentence>", "quote": "<the exact words from the change>"}]}`;

export const RULE_BODY_TEMPLATE = '{{agentResponse}}';

export function ruleSteps(webtriggerUrl: string, secretHeader: string): string[] {
  return [
    'Go to Jira settings → System → Global automation (or Automation in a project for a narrower scope) and create a rule.',
    'Trigger: "Work item commented". (Create a second rule with "Field value changed: Description" for description edits.)',
    'Scope: all projects that hold upstream work you follow, or Global.',
    `Condition: JQL condition: ${FOLLOWED_JQL}`,
    `Action: "Send web request" (fetches who depends on the item). URL: ${webtriggerUrl}${CONTEXT_QUERY}. Method: GET. Header ${secretHeader}: <secret below>. Web request body: Empty. Turn on "Delay execution of subsequent rule actions until we've received a response".`,
    `Action: "Use Rovo agent" → ${RULE_AGENT_NAME} (not ${AGENT_NAME}: that one is for chat), with the prompt below.`,
    `Action: "Send web request" (sends the verdict to Ripple). URL: ${webtriggerUrl}. Method: POST. Header ${secretHeader}: <secret below>. Web request body: change it from Empty to "Custom data", and enter ${RULE_BODY_TEMPLATE}. Without this, Ripple gets nothing.`,
    `Name the rule "${RULE_NAME}" and turn it on. Then add a comment to a followed work item: this page shows "Connected" when the first verdict arrives.`,
  ];
}
